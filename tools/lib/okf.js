'use strict';

const fs = require('fs');
const path = require('path');
const { splitFrontmatter, formatMarkdown } = require('./yaml-io');
const { slugify } = require('./hash');
const { captureSignal } = require('./capture');
const {
  utcNowIso,
  atomicWriteText,
  walkFiles,
  relPath,
  loadManifest,
  loadEntities,
  scanRecords,
  isActiveHead,
  addDays
} = require('./model');

function verifiedBlock(meta) {
  const trust = String(meta.trust || 'agent');
  const prefix = trust === 'owner' ? 'human' : 'agent';
  let at = String(meta.last_confirmed || meta.observed_at || utcNowIso());
  if (at.length === 10) at = `${at}T00:00:00Z`;
  return { by: `${prefix}:${trust}`, at };
}

function staleAfter(meta, staleDays) {
  if (meta.review_after) return `${String(meta.review_after).slice(0, 10)}T00:00:00Z`;
  if (meta.last_confirmed) return `${addDays(meta.last_confirmed, staleDays)}T00:00:00Z`;
  return null;
}

/**
 * Export living Brepo knowledge into a portable Google Cloud Open Knowledge Format (OKF v0.2) bundle.
 */
function exportOkf(root, outDir) {
  const absOut = path.resolve(root, outDir);
  fs.mkdirSync(absOut, { recursive: true });
  const manifest = loadManifest(root);
  const staleDays = Number(manifest.settings?.stale_after_days || 180);
  const nowIso = utcNowIso();
  const entities = loadEntities(root);
  const exported = [];

  // 1. Entities + active facts grouped by entity
  const facts = scanRecords(root, 'knowledge/facts', 'fact').filter(isActiveHead);
  const byEnt = new Map();
  for (const f of facts) {
    const eid = f.meta.entity || 'unknown';
    if (!byEnt.has(eid)) byEnt.set(eid, []);
    byEnt.get(eid).push(f);
  }

  for (const ent of entities) {
    const entFacts = byEnt.get(ent.id) || [];
    const sources = Array.from(new Set(entFacts.flatMap((f) => Array.isArray(f.meta.derived_from) ? f.meta.derived_from : [])));
    const okfMeta = {
      okf_version: '0.2',
      type: 'entity',
      id: ent.id,
      title: ent.display_name,
      kind: ent.kind,
      aliases: ent.aliases,
      sources,
      generated: nowIso,
      verified: { by: 'human:owner', at: nowIso },
      status: ent.status || 'active',
      stale_after: `${addDays(nowIso.slice(0, 10), staleDays)}T00:00:00Z`
    };
    const body = [
      `# ${ent.display_name}`,
      '',
      ent.summary || '',
      '',
      '## Active Facts',
      ...(entFacts.length ? entFacts.map((f) => `- **${f.meta.predicate}**: ${f.meta.value} *(valid_from: ${f.meta.valid_from})*`) : ['- None.'])
    ].join('\n');
    const relOut = `entities/${ent.id}.md`;
    atomicWriteText(path.join(absOut, relOut), formatMarkdown(okfMeta, body));
    exported.push({ path: relOut, type: 'entity', title: ent.display_name });
  }

  // 2. Skills, guidance, decisions
  for (const [dir, okfType] of [
    ['knowledge/skills', 'procedure'],
    ['knowledge/guidance', 'policy'],
    ['knowledge/decisions', 'decision']
  ]) {
    for (const r of scanRecords(root, dir).filter(isActiveHead)) {
      const slug = slugify(r.meta.slug || r.meta.id || path.basename(r.path, '.md'));
      const relOut = `${okfType}s/${slug}.md`;
      const okfMeta = {
        okf_version: '0.2',
        type: okfType,
        id: r.meta.id || slug,
        title: r.meta.title || slug,
        sources: Array.isArray(r.meta.derived_from) ? r.meta.derived_from : [],
        generated: nowIso,
        verified: verifiedBlock(r.meta),
        status: r.meta.status || 'active',
        stale_after: staleAfter(r.meta, staleDays)
      };
      atomicWriteText(path.join(absOut, relOut), formatMarkdown(okfMeta, r.body));
      exported.push({ path: relOut, type: okfType, title: okfMeta.title });
    }
  }

  // 3. Bundle index.md & log.md
  const indexMd = [
    '# OKF v0.2 Bundle Index',
    '',
    `Exported from Brepo on ${nowIso}. Total documents: ${exported.length}.`,
    '',
    ...exported.map((e) => `- [${e.title}](${e.path}) (\`${e.type}\`)`)
  ].join('\n');
  atomicWriteText(path.join(absOut, 'index.md'), indexMd + '\n');

  const logMd = [
    '# OKF Export Log',
    '',
    `- ${nowIso} | export | ${exported.length} documents exported from Brepo v2.0`
  ].join('\n');
  atomicWriteText(path.join(absOut, 'log.md'), logMd + '\n');

  return { outDir: absOut, count: exported.length, files: exported };
}

/**
 * Forgiving Reader Rule import:
 * Stores external OKF Markdown documents immutably under sources/okf-imports/
 * and emits curation signals so untrusted content never directly mutates knowledge/.
 */
function importOkf(root, inDir, opts = {}) {
  const absIn = path.resolve(inDir);
  if (!fs.existsSync(absIn)) {
    throw new Error(`OKF import directory not found: ${absIn}`);
  }
  const files = walkFiles(absIn, { exts: new Set(['.md']) });
  const imported = [];
  const signals = [];

  for (const f of files) {
    const sub = relPath(absIn, f);
    if (sub === 'index.md' || sub === 'log.md') continue;
    const raw = fs.readFileSync(f, 'utf8');
    const { meta, body } = splitFrontmatter(raw);
    const slug = slugify(path.basename(f, '.md'));
    const destRel = `sources/okf-imports/${utcNowIso().slice(0, 10)}-${slug}.md`;
    const destFull = path.join(root, destRel);

    const wrappedMeta = {
      type: 'source',
      id: `src-okf-${slug}-${utcNowIso().slice(0, 10).replace(/-/g, '')}`,
      title: meta.title || slug,
      source_kind: 'okf-import',
      original_type: meta.type || 'unknown',
      trust: 'external',
      sensitivity: meta.sensitivity || 'internal',
      captured_at: utcNowIso(),
      original_path: sub
    };
    atomicWriteText(destFull, formatMarkdown(wrappedMeta, body));
    imported.push(destRel);

    const sig = captureSignal(root, {
      emittedBy: opts.emittedBy || 'agent-curator-00000003',
      kind: 'uncurated_claim',
      severity: 'medium',
      targetNamespace: meta.type === 'procedure' ? 'skills' : (meta.type === 'policy' ? 'guidance' : 'facts'),
      summary: `Review imported OKF document "${wrappedMeta.title}" (${destRel}) before promoting to knowledge/.`,
      evidence: [destRel],
      idempotencyKey: `okf-import:${destRel}`
    });
    signals.push(sig);
  }

  return {
    imported_count: imported.length,
    imported_files: imported,
    emitted_signals: signals.length
  };
}

module.exports = {
  exportOkf,
  importOkf
};
