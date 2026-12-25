'use strict';

const fs = require('fs');
const path = require('path');
const { splitFrontmatter, formatMarkdown } = require('./yaml-io');
const { withWriteLock } = require('./locking');
const { sha256, slugify } = require('./hash');
const {
  today,
  utcNowIso,
  atomicWriteText,
  ensureVaultDirs,
  walkFiles,
  relPath,
  loadPolicy,
  defaultOwnerActor,
  makeRecordId,
  gitHeadSha
} = require('./model');

/**
 * Non-destructive migration from legacy Brepo v1 flat folders
 * (profile/, projects/, memories/, skills/, rules/, inbox/)
 * into the clean four-plane v2.0 layout without fabricating confidence values.
 */
function migrateV1Vault(root, opts = {}) {
  return withWriteLock(root, () => {
    const dryRun = Boolean(opts.dryRun);
    const planned = [];

    function planCopy(srcFull, destRel, transform) {
      const destFull = path.join(root, destRel);
      if (fs.existsSync(destFull)) return;
      const raw = fs.readFileSync(srcFull, 'utf8');
      const output = transform ? transform(raw, srcFull, destRel) : raw;
      planned.push({ from: relPath(root, srcFull), to: destRel, output, srcFull });
    }

    const legacyMap = [
      { dir: 'profile', kind: 'profile' },
      { dir: 'projects', kind: 'projects' },
      { dir: 'memories', kind: 'memories' }
    ];

    for (const { dir, kind } of legacyMap) {
      const full = path.join(root, dir);
      if (!fs.existsSync(full)) continue;
      for (const f of walkFiles(full)) {
        const sub = relPath(full, f);
        const destRel = `knowledge/notes/${kind}/${sub}`;
        if (f.endsWith('.md')) {
          planCopy(f, destRel, (raw) => {
            const { meta, body } = splitFrontmatter(raw);
            const nextMeta = {
              type: 'note',
              id: meta.id || `note-${kind}-${slugify(path.basename(f, '.md'))}`,
              kind: kind === 'memories' ? 'memory' : (kind === 'projects' ? 'project' : kind),
              title: meta.title || path.basename(f, '.md'),
              authoritative: false,
              tags: Array.isArray(meta.tags) ? meta.tags : [kind],
              links: Array.isArray(meta.links) ? meta.links : [],
              sensitivity: meta.sensitivity || 'internal',
              summary: meta.summary || '',
              updated: meta.updated || today()
            };
            return formatMarkdown(nextMeta, body);
          });
        } else {
          planCopy(f, destRel);
        }
      }
    }

    // skills/builtin & skills/custom -> knowledge/skills/
    const skillsDir = path.join(root, 'skills');
    if (fs.existsSync(skillsDir)) {
      for (const f of walkFiles(skillsDir, { exts: new Set(['.md']) })) {
        const slug = slugify(path.basename(f, '.md'));
        const origin = relPath(skillsDir, f).startsWith('builtin/') ? 'builtin' : 'custom';
        planCopy(f, `knowledge/skills/${slug}.md`, (raw) => {
          const { meta, body } = splitFrontmatter(raw);
          const nextMeta = {
            type: 'skill',
            id: meta.id || `skill-${slug}-v1`,
            slug,
            title: meta.title || slug,
            status: 'active',
            version: 1,
            origin,
            domain: meta.domain || 'general',
            triggers: Array.isArray(meta.triggers) ? meta.triggers : [slug],
            inputs: Array.isArray(meta.inputs) ? meta.inputs : [],
            outputs: Array.isArray(meta.outputs) ? meta.outputs : [],
            verification: Array.isArray(meta.verification) ? meta.verification : [],
            entities: [],
            derived_from: [],
            tags: Array.isArray(meta.tags) ? meta.tags : ['skill'],
            links: Array.isArray(meta.links) ? meta.links : [],
            sensitivity: meta.sensitivity || 'public',
            trust: 'owner',
            confidence: null,
            observed_at: utcNowIso(),
            last_confirmed: meta.updated || today(),
            review_after: null,
            supersedes: null,
            pinned: false,
            summary: meta.summary || meta.title || slug
          };
          return formatMarkdown(nextMeta, body);
        });
      }
    }

    // rules/ -> knowledge/guidance/
    const rulesDir = path.join(root, 'rules');
    if (fs.existsSync(rulesDir)) {
      for (const f of walkFiles(rulesDir, { exts: new Set(['.md']) })) {
        const slug = slugify(path.basename(f, '.md'));
        planCopy(f, `knowledge/guidance/${slug}.md`, (raw) => {
          const { meta, body } = splitFrontmatter(raw);
          const nextMeta = {
            type: 'guidance',
            id: meta.id || `guid-${slug}-v1`,
            slug,
            title: meta.title || slug,
            status: 'active',
            domain: 'governance',
            scope: 'all',
            priority: 'high',
            policy_rule: meta.summary || `Follow ${meta.title || slug}.`,
            anti_patterns: [],
            entities: [],
            derived_from: [],
            tags: Array.isArray(meta.tags) ? meta.tags : ['guidance'],
            links: Array.isArray(meta.links) ? meta.links : [],
            sensitivity: meta.sensitivity || 'internal',
            trust: 'owner',
            observed_at: utcNowIso(),
            last_confirmed: meta.updated || today(),
            review_after: null,
            supersedes: null,
            pinned: false,
            summary: meta.summary || meta.title || slug
          };
          return formatMarkdown(nextMeta, body);
        });
      }
    }

    // inbox/ -> factory/signals/
    const inboxDir = path.join(root, 'inbox');
    if (fs.existsSync(inboxDir)) {
      for (const f of walkFiles(inboxDir, { exts: new Set(['.md']) })) {
        const nowIso = utcNowIso();
        const id = makeRecordId('sig-mig', path.basename(f, '.md'), nowIso);
        planCopy(f, `factory/signals/${nowIso.slice(0, 10)}/${id}.md`, (raw) => {
          const { meta, body } = splitFrontmatter(raw);
          return formatMarkdown(
            {
              type: 'signal',
              id,
              kind: 'observation',
              severity: 'low',
              status: 'open',
              emitted_by: 'agent-executor-00000004',
              summary: meta.summary || meta.title || `Migrated inbox item ${path.basename(f)}`,
              target_namespace: 'mixed',
              entities: [],
              related_paths: [],
              evidence: [],
              idempotency_key: `migrate:${relPath(root, f)}`,
              created_at: nowIso,
              proposal_id: null,
              resolved_at: null,
              resolved_by_receipt: null,
              resolution_note: null
            },
            body
          );
        });
      }
    }

    if (dryRun) {
      return { dry_run: true, operations: planned.map((p) => ({ from: p.from, to: p.to })) };
    }

    ensureVaultDirs(root);
    const touched = [];
    for (const p of planned) {
      atomicWriteText(path.join(root, p.to), p.output);
      touched.push({ path: p.to, action: 'migrate', before_hash: null, after_hash: sha256(p.output) });
    }

    if (touched.length) {
      const policy = loadPolicy(root);
      const actor = opts.actor || defaultOwnerActor(policy);
      const nowIso = utcNowIso();
      const rcptId = makeRecordId('rcpt-migrate', 'v1-to-v2', nowIso);
      const rcptRel = `factory/receipts/${rcptId}.md`;
      atomicWriteText(
        path.join(root, rcptRel),
        formatMarkdown(
          {
            type: 'receipt',
            id: rcptId,
            mode: 'migration',
            status: 'committed',
            actor_id: actor,
            created_at: nowIso,
            committed_at: nowIso,
            parent_revision: gitHeadSha(root),
            touched_files: touched
          },
          `Non-destructively migrated ${touched.length} legacy v1 file(s) into four-plane layout. Original v1 files were preserved for manual verification before removal.`
        )
      );
      return { dry_run: false, migrated: touched.length, receipt_id: rcptId, receipt_path: rcptRel, operations: planned.map((p) => ({ from: p.from, to: p.to })) };
    }

    return { dry_run: false, migrated: 0, operations: [] };
  });
}

module.exports = {
  migrateV1Vault
};
