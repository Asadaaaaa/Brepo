'use strict';

const fs = require('fs');
const path = require('path');
const { sha256 } = require('./hash');
const { splitFrontmatter } = require('./yaml-io');
const {
  SPEC_VERSION,
  PROTOCOL,
  today,
  atomicWriteText,
  walkFiles,
  relPath,
  loadManifest,
  loadEntities,
  scanRecords,
  isActiveHead,
  extractWikilinks,
  extractTitleFromHtml,
  extractTitleFromMd,
  getPlane
} = require('./model');
const { buildBootstrap } = require('./bootstrap');
const { curateScan, buildSleepPack } = require('./curate');
const { collectSearchableDocs, buildBm25Index } = require('./search');
const { queryWhy } = require('./query');
const { lintVault } = require('./lint');
const { listProjects, getSchedule, getStakeholdersDirectory } = require('./projects');
const { loadDevicesConfig, detectCurrentDevice } = require('./devices');

function cleanGeneratedViews(root) {
  const byEntDir = path.join(root, '_generated', 'views', 'by-entity');
  fs.mkdirSync(byEntDir, { recursive: true });
  for (const name of fs.readdirSync(byEntDir)) {
    if (name.endsWith('.md')) fs.unlinkSync(path.join(byEntDir, name));
  }
}

function buildNodeList(root, manifest) {
  const maxSrcBytes = Number(manifest.settings?.max_source_preview_bytes || 4096);
  const nodes = [];

  function pushFile(filePath) {
    const rp = relPath(root, filePath);
    if (rp.startsWith('factory/_staging/') || rp.startsWith('_generated/')) return;
    if (rp.startsWith('factory/schema/') || rp.startsWith('factory/activity/') || rp.startsWith('factory/discovery/')) return;
    const ext = path.extname(rp).toLowerCase();
    if (!['.md', '.json', '.html'].includes(ext)) return;

    const raw = fs.readFileSync(filePath, 'utf8');
    const stat = fs.statSync(filePath);
    const mtime = stat.mtime.toISOString().slice(0, 10);
    const slug = path.basename(rp, ext);
    const idNoExt = rp.slice(0, -ext.length);
    const plane = getPlane(rp);

    let title = slug;
    let type = plane;
    let id = idNoExt;
    let status = 'active';
    let trust = plane === 'sources' ? 'external' : 'owner';
    let authoritative = true;
    let sensitivity = 'internal';
    let tags = [];
    let links = [];
    let derivedFrom = [];
    let supersedes = null;
    let entities = [];
    let validFrom = null;
    let validUntil = null;
    let lastConfirmed = null;
    let confidence = null;
    let pinned = false;
    let summary = '';
    let updated = mtime;
    let content = '';
    let meta = {};

    if (ext === '.md') {
      const parsed = splitFrontmatter(raw);
      meta = parsed.meta || {};
      const body = parsed.body.trim();
      title = meta.title || meta.display_name || extractTitleFromMd(body, meta.id || slug);
      type = meta.type || (plane === 'agents' ? 'agent' : (plane === 'sources' ? 'source' : 'note'));
      id = meta.id || idNoExt;
      status = meta.status || 'active';
      trust = meta.trust || trust;
      authoritative = type === 'note' ? false : (meta.authoritative !== false);
      sensitivity = meta.sensitivity || 'internal';
      tags = Array.isArray(meta.tags) ? meta.tags : [];
      const fmLinks = Array.isArray(meta.links) ? meta.links : [];
      const inlineLinks = extractWikilinks(body);
      links = Array.from(new Set([...fmLinks, ...inlineLinks]));
      derivedFrom = Array.isArray(meta.derived_from) ? meta.derived_from : [];
      supersedes = meta.supersedes || null;
      entities = meta.entity ? [meta.entity] : (Array.isArray(meta.entities) ? meta.entities : []);
      if (type === 'project') {
        if (!entities.includes(meta.slug || slug)) entities.push(meta.slug || slug);
        for (const s of Array.isArray(meta.stakeholders) ? meta.stakeholders : []) {
          if (s && s.entity_id) entities.push(s.entity_id);
        }
      }
      validFrom = meta.valid_from || null;
      validUntil = meta.valid_until || null;
      lastConfirmed = meta.last_confirmed || null;
      confidence = meta.confidence !== undefined ? meta.confidence : null;
      pinned = Boolean(meta.pinned);
      summary = meta.summary || meta.policy_rule || '';
      updated = meta.updated || String(meta.observed_at || meta.decided_at || meta.occurred_at || meta.created_at || mtime).slice(0, 10);
      content = plane === 'sources' ? body.slice(0, maxSrcBytes) : body;
    } else if (ext === '.json') {
      content = raw;
      type = rp.startsWith('knowledge/notes/') ? 'note' : 'json';
      authoritative = type !== 'note';
      try {
        const parsed = JSON.parse(raw);
        if (parsed.title) title = parsed.title;
        if (parsed.summary) summary = parsed.summary;
        if (parsed.sensitivity) sensitivity = parsed.sensitivity;
        if (parsed.updated) updated = parsed.updated;
        if (Array.isArray(parsed.tags)) tags = parsed.tags;
        if (Array.isArray(parsed.links)) links = parsed.links;
      } catch (_) {
        summary = 'Invalid JSON file';
      }
      if (!summary) summary = `JSON data (${rp})`;
    } else if (ext === '.html') {
      title = extractTitleFromHtml(raw, slug);
      type = 'note';
      authoritative = false;
      summary = `Interactive HTML note (${rp})`;
      content = '';
    }

    const parts = rp.split('/');
    const folder = parts[0] === 'knowledge' ? `knowledge/${parts[1]}` : (parts[0] === 'factory' ? `factory/${parts[1]}` : parts[0]);

    // Store slim meta for UI (avoid duplicating full body & keep brain-data.js compact <= 1.5 MB at 300 nodes)
    nodes.push({
      id: idNoExt,
      recordId: id,
      slug,
      path: rp,
      plane,
      folder,
      ext,
      title,
      type,
      status,
      trust,
      authoritative,
      tags,
      entities,
      links,
      derived_from: derivedFrom,
      supersedes,
      valid_from: validFrom,
      valid_until: validUntil,
      last_confirmed: lastConfirmed,
      confidence,
      pinned,
      sensitivity,
      summary,
      updated,
      digest: sha256(raw),
      meta,
      content
    });
  }

  for (const dir of ['sources', 'knowledge', 'factory', 'agents']) {
    const full = path.join(root, dir);
    if (!fs.existsSync(full)) continue;
    for (const f of walkFiles(full)) pushFile(f);
  }

  return nodes;
}

function buildGraphEdges(nodes) {
  const byId = new Map();
  const byRecordId = new Map();
  const byPath = new Map();
  const bySlug = new Map();

  for (const n of nodes) {
    byId.set(n.id.toLowerCase(), n);
    byRecordId.set(String(n.recordId).toLowerCase(), n);
    byPath.set(n.path.toLowerCase(), n);
    if (!bySlug.has(n.slug.toLowerCase())) bySlug.set(n.slug.toLowerCase(), n);
  }

  function resolve(ref) {
    const clean = String(ref || '').replace(/^\//, '').toLowerCase();
    return byPath.get(clean) || byId.get(clean) || byRecordId.get(clean) || bySlug.get(clean) || null;
  }

  const edgeSet = new Set();
  const edges = [];

  function addEdge(source, target, strength, label = null, sharedTags = []) {
    if (!source || !target || source === target) return;
    const key = [source, target].sort().join('::') + '::' + strength;
    if (edgeSet.has(key)) return;
    edgeSet.add(key);
    const e = { source, target, strength };
    if (label) e.label = label;
    if (sharedTags.length) e.sharedTags = sharedTags;
    edges.push(e);
  }

  const strongPairs = new Set();
  for (const n of nodes) {
    for (const ref of n.links || []) {
      const t = resolve(ref);
      if (t && t.id !== n.id) {
        addEdge(n.id, t.id, 'strong', 'link');
        strongPairs.add([n.id, t.id].sort().join('::'));
      }
    }
    for (const ref of n.derived_from || []) {
      const t = resolve(ref);
      if (t && t.id !== n.id) addEdge(n.id, t.id, 'lineage', 'derived_from');
    }
    if (n.supersedes) {
      const t = resolve(n.supersedes);
      if (t && t.id !== n.id) addEdge(n.id, t.id, 'supersedes', 'supersedes');
    }
    if (n.type === 'proposal') {
      for (const sid of n.meta.resolves_signals || []) {
        const t = resolve(sid);
        if (t) addEdge(n.id, t.id, 'lineage', 'resolves_signal');
      }
    }
    if (n.type === 'review') {
      const t = resolve(n.meta.proposal_id);
      if (t) addEdge(n.id, t.id, 'lineage', 'reviews');
    }
    if (n.type === 'receipt' && n.meta.proposal_id) {
      const t = resolve(n.meta.proposal_id);
      if (t) addEdge(n.id, t.id, 'lineage', 'publishes');
    }
    // Link project docs to project dossier, and project dossiers to stakeholder entities
    if (n.path.startsWith('knowledge/projects/') && n.path.includes('/docs/')) {
      const projSlug = n.path.split('/')[2];
      const parent = resolve(`knowledge/projects/${projSlug}/project.md`);
      if (parent) {
        addEdge(n.id, parent.id, 'strong', 'project_doc');
        strongPairs.add([n.id, parent.id].sort().join('::'));
      }
    }
    if (n.type === 'project') {
      for (const s of Array.isArray(n.meta.stakeholders) ? n.meta.stakeholders : []) {
        if (s && s.entity_id) {
          const t = resolve(s.entity_id);
          if (t) {
            addEdge(n.id, t.id, 'strong', s.role || 'stakeholder');
            strongPairs.add([n.id, t.id].sort().join('::'));
          }
        }
      }
    }
  }

  // Bounded weak links (shared tags): ignore overly common tags and cap per-node weak edges
  // so 300+ nodes sharing a tag never explode quadratically into 45k edges / multi-MB brain-data.js
  const tagCandidates = nodes.filter((n) => n.plane !== 'factory' && n.status !== 'superseded' && n.status !== 'retracted');
  const tagFreq = new Map();
  for (const n of tagCandidates) {
    for (const t of new Set((n.tags || []).map((x) => x.toLowerCase()))) {
      tagFreq.set(t, (tagFreq.get(t) || 0) + 1);
    }
  }
  const commonTagThreshold = Math.max(12, Math.floor(tagCandidates.length * 0.35));
  const weakCountByNode = new Map();
  const MAX_WEAK_PER_NODE = 3;
  const MAX_WEAK_TOTAL = 600;
  let weakAdded = 0;

  for (let i = 0; i < tagCandidates.length && weakAdded < MAX_WEAK_TOTAL; i++) {
    const a = tagCandidates[i];
    if ((weakCountByNode.get(a.id) || 0) >= MAX_WEAK_PER_NODE) continue;
    const aTags = (a.tags || []).map((t) => t.toLowerCase()).filter((t) => (tagFreq.get(t) || 0) <= commonTagThreshold);
    if (!aTags.length) continue;
    const aSet = new Set(aTags);
    for (let j = i + 1; j < tagCandidates.length && weakAdded < MAX_WEAK_TOTAL; j++) {
      if ((weakCountByNode.get(a.id) || 0) >= MAX_WEAK_PER_NODE) break;
      const b = tagCandidates[j];
      if ((weakCountByNode.get(b.id) || 0) >= MAX_WEAK_PER_NODE) continue;
      const pairKey = [a.id, b.id].sort().join('::');
      if (strongPairs.has(pairKey)) continue;
      const shared = (b.tags || []).filter((t) => aSet.has(t.toLowerCase()));
      if (shared.length > 0) {
        addEdge(a.id, b.id, 'weak', 'shared_tag', shared);
        weakCountByNode.set(a.id, (weakCountByNode.get(a.id) || 0) + 1);
        weakCountByNode.set(b.id, (weakCountByNode.get(b.id) || 0) + 1);
        weakAdded++;
      }
    }
  }

  return edges;
}

/**
 * Compact active-head INDEX.md strictly capped at maxIndexChars (default 6000)
 * so AI context cost stays bounded even at 300+ nodes.
 */
function buildCompactIndex(nodes, { now, openSignalsCount, pendingPropsCount, lintOk, errorCount, maxChars }) {
  const cap = Number(maxChars || 6000);
  const header = [
    '# INDEX.md — Brepo Active Head Map',
    '',
    `> Generated ${now} | Total nodes: **${nodes.length}** | Open signals: **${openSignalsCount}** | Pending proposals: **${pendingPropsCount}** | Lint: **${lintOk ? 'CLEAN' : `${errorCount} ERR`}**`,
    '> Startup: prefer `_generated/views/bootstrap-executor.md`. For one project: `node tools/brepo.js project brief <slug>`.',
    '> FORBIDDEN for AI: `brain-data.js`, `_generated/indexes/search-index.json`, bulk `projects/`.',
    ''
  ].join('\n');

  const activeGroups = [
    ['Projects', nodes.filter((n) => n.type === 'project' && n.status !== 'archived')],
    ['Guidance', nodes.filter((n) => n.type === 'guidance' && n.status === 'active')],
    ['Skills', nodes.filter((n) => n.type === 'skill' && n.status === 'active')],
    ['Decisions', nodes.filter((n) => n.type === 'decision' && (n.status === 'accepted' || n.status === 'active'))],
    ['Pinned Facts', nodes.filter((n) => n.type === 'fact' && n.status === 'active' && n.pinned)],
    ['Notes & Agents', nodes.filter((n) => (n.type === 'note' || n.type === 'agent') && n.ext === '.md' && !n.path.includes('/docs/'))]
  ];

  let out = header;
  for (const [label, list] of activeGroups) {
    if (!list.length) continue;
    const sectionHead = `\n## ${label} (${list.length})\n`;
    if (out.length + sectionHead.length >= cap - 120) {
      out += `\n*(Index capped at ${cap} chars; use \`node tools/brepo.js query search\` for remaining nodes.)*\n`;
      break;
    }
    out += sectionHead;
    let omitted = 0;
    for (const n of list) {
      const line = `- \`${n.path}\` — ${String(n.title).slice(0, 60)}\n`;
      if (out.length + line.length > cap - 140) {
        omitted++;
        continue;
      }
      out += line;
    }
    if (omitted > 0) {
      out += `- *... +${omitted} more (use \`query search\`)*\n`;
    }
  }

  return out.slice(0, cap).trimEnd() + '\n';
}

function rebuildVault(root) {
  const manifest = loadManifest(root);
  const now = today();
  const staleDays = Number(manifest.settings?.stale_after_days || 180);
  cleanGeneratedViews(root);

  const entities = loadEntities(root);
  const projects = listProjects(root);
  const schedule = getSchedule(root, { days: 60 });
  const stakeholders = getStakeholdersDirectory(root);
  const devicesConfig = loadDevicesConfig(root);
  const currentDevice = detectCurrentDevice(root);

  const nodes = buildNodeList(root, manifest);
  const edges = buildGraphEdges(nodes);
  const scan = curateScan(root, { emitSignals: false, today: now });
  const sleepPack = buildSleepPack(root, { emitSignals: false });

  const facts = scanRecords(root, 'knowledge/facts', 'fact');
  const activeFacts = facts.filter(isActiveHead);
  const events = scanRecords(root, 'knowledge/events', 'event');
  const signals = scanRecords(root, 'factory/signals', 'signal');
  const proposals = scanRecords(root, 'factory/proposals', 'proposal');
  const reviews = scanRecords(root, 'factory/reviews', 'review');
  const receipts = scanRecords(root, 'factory/receipts', 'receipt');

  const writtenGenerated = {};
  function writeGen(rel, text) {
    atomicWriteText(path.join(root, rel), text);
    writtenGenerated[rel] = sha256(text);
  }

  // 1. Bootstrap profiles
  const bootstraps = {};
  for (const prof of ['personal', 'default', 'executor', 'curator']) {
    const b = buildBootstrap(root, { profile: prof });
    bootstraps[prof] = b;
    writeGen(`_generated/views/bootstrap-${prof}.md`, b.markdown);
  }

  // 2. Projects & Schedule views
  writeGen('_generated/views/projects.md', [
    '# Projects Directory',
    '',
    `> Total dossiers: ${projects.length} | Current device: \`${currentDevice.id}\``,
    '',
    ...(projects.length
      ? [
          '| Slug | Category | Ownership | Priority | Status | Todos | Devices | Summary |',
          '| --- | --- | --- | --- | --- | --- | --- | --- |',
          ...projects.map((p) => `| \`${p.slug}\` | ${p.category} | ${p.ownership} | ${p.priority} | ${p.status} | ${p.todo_stats.done}/${p.todo_stats.total} | ${p.held_on.join(', ') || '-'} | ${String(p.summary || '').replace(/\|/g, '\\|')} |`)
        ]
      : ['No projects registered yet.']),
    ''
  ].join('\n'));

  writeGen('_generated/views/schedule.md', [
    '# Unified Schedule (next 60 days)',
    '',
    ...(schedule.length
      ? schedule.map((ev) => `- \`${ev.date}\` [${ev.kind}] **${ev.project}** (${ev.priority}): ${ev.title}${ev.with ? ` — ${ev.with}` : ''}`)
      : ['No upcoming appointments, deadlines, or due todos.']),
    ''
  ].join('\n'));

  // 3. Catalog view
  writeGen('_generated/views/catalog.md', [
    '# Knowledge Catalog',
    '',
    `> Generated on ${now}. Total indexed records: ${nodes.length}.`,
    '',
    '| Path | Type | Status | Trust | Title |',
    '| --- | --- | --- | --- | --- |',
    ...nodes.map((n) => `| \`${n.path}\` | ${n.type} | ${n.status} | ${n.trust} | ${String(n.title).replace(/\|/g, '\\|')} |`),
    ''
  ].join('\n'));

  // 4. Conflicts & Stale views
  const conflicts = scan.findings.filter((f) => f.kind === 'contradiction');
  const staleItems = scan.findings.filter((f) => f.kind === 'stale');
  writeGen('_generated/views/conflicts.md', [
    '# Conflicts',
    '',
    ...(conflicts.length ? conflicts.map((c) => `- [${c.severity}] ${c.summary}`) : ['No active conflicts detected.']),
    ''
  ].join('\n'));
  writeGen('_generated/views/stale.md', [
    '# Stale Knowledge',
    '',
    `> Threshold: ${staleDays} days.`,
    '',
    ...(staleItems.length ? staleItems.map((s) => `- [${s.severity}] ${s.summary}`) : ['All canonical records are fresh.']),
    ''
  ].join('\n'));

  // 5. Factory Queue view
  const openSignals = signals.filter((s) => s.meta.status === 'open' || s.meta.status === 'proposed');
  const pendingProps = proposals.filter((p) => p.meta.status !== 'published' && p.meta.status !== 'rejected');
  writeGen('_generated/views/factory-queue.md', [
    '# Factory Queue',
    '',
    `## Open / Proposed Signals (${openSignals.length})`,
    ...(openSignals.length ? openSignals.map((s) => `- [${s.meta.severity}] \`${s.meta.id}\` (${s.meta.kind}, ${s.meta.status}): ${s.meta.summary}`) : ['- None.']),
    '',
    `## Pending Proposals (${pendingProps.length})`,
    ...(pendingProps.length ? pendingProps.map((p) => `- \`${p.meta.id}\` (${p.meta.status}): ${p.meta.title}`) : ['- None.']),
    ''
  ].join('\n'));

  // 6. Timeline view
  const timeline = [
    ...events.map((e) => ({ at: String(e.meta.occurred_at || ''), kind: 'event', id: e.meta.id, path: e.path, summary: e.meta.summary })),
    ...receipts.map((r) => ({ at: String(r.meta.committed_at || r.meta.created_at || ''), kind: 'receipt', mode: r.meta.mode, id: r.meta.id, path: r.path, summary: r.body.split('\n')[0] || r.meta.mode }))
  ].sort((a, b) => b.at.localeCompare(a.at));
  writeGen('_generated/views/timeline.md', [
    '# Timeline',
    '',
    ...(timeline.length ? timeline.map((t) => `- \`${t.at}\` [${t.kind}${t.mode ? `:${t.mode}` : ''}] \`${t.id}\`: ${t.summary}`) : ['- Empty.']),
    ''
  ].join('\n'));

  // 7. By-entity views
  for (const ent of entities) {
    const entFacts = activeFacts.filter((f) => f.meta.entity === ent.id);
    const entEvents = events.filter((e) => Array.isArray(e.meta.entities) && e.meta.entities.includes(ent.id));
    writeGen(`_generated/views/by-entity/${ent.id}.md`, [
      `# ${ent.display_name} (\`${ent.id}\`)`,
      '',
      `Kind: **${ent.kind}** | Aliases: ${ent.aliases.length ? ent.aliases.join(', ') : 'none'}`,
      '',
      ent.summary || '',
      '',
      '## Active Facts',
      ...(entFacts.length ? entFacts.map((f) => `- **${f.meta.predicate}**: ${f.meta.value} *(valid_from: ${f.meta.valid_from}, trust: ${f.meta.trust})*`) : ['- None.']),
      '',
      '## Related Events',
      ...(entEvents.length ? entEvents.map((e) => `- \`${String(e.meta.occurred_at || '').slice(0, 10)}\`: ${e.meta.summary}`) : ['- None.']),
      ''
    ].join('\n'));
  }

  // 8. Graph & Lexical indexes
  writeGen('_generated/indexes/graph.md', [
    '# Graph Index',
    '',
    `Nodes: ${nodes.length} | Edges: ${edges.length}`,
    '',
    ...edges.filter((e) => e.strength !== 'weak').map((e) => `- \`${e.source}\` --(${e.label || e.strength})--> \`${e.target}\``),
    ''
  ].join('\n'));

  const searchableDocs = collectSearchableDocs(root);
  const bm25Index = buildBm25Index(searchableDocs);
  writeGen('_generated/indexes/lexical.md', [
    '# Lexical Index Summary',
    '',
    `Engine: pure-js-bm25 | Documents: ${bm25Index.docCount} | Terms: ${Object.keys(bm25Index.df).length} | Digest: \`${bm25Index.source_digest}\``,
    ''
  ].join('\n'));
  atomicWriteText(path.join(root, '_generated/indexes/search-index.json'), JSON.stringify(bm25Index));

  // 9. _generated/manifest.json
  const genManifest = {
    spec_version: SPEC_VERSION,
    generatedAt: new Date().toISOString(),
    generated_policy: manifest.settings?.generated_policy || 'local',
    files: writtenGenerated
  };
  atomicWriteText(path.join(root, '_generated/manifest.json'), JSON.stringify(genManifest, null, 2) + '\n');

  // 10. Strict lint
  const lintReport = lintVault(root, { strict: true });

  // 11. Lineage index
  const lineage = {};
  for (const n of nodes) {
    if (n.plane === 'knowledge' && ['fact', 'skill', 'guidance', 'decision', 'event'].includes(n.type)) {
      const w = queryWhy(root, n.type, n.recordId);
      if (w.found) lineage[n.id] = w.chain;
    }
  }

  // 12. Compact root INDEX.md (active heads only, capped at max_index_chars)
  const indexMd = buildCompactIndex(nodes, {
    now,
    openSignalsCount: openSignals.length,
    pendingPropsCount: pendingProps.length,
    lintOk: lintReport.ok,
    errorCount: lintReport.error_count,
    maxChars: manifest.settings?.max_index_chars || 6000
  });
  atomicWriteText(path.join(root, 'INDEX.md'), indexMd);

  // 13. Deduplicated brain-data.js (no raw field duplication!)
  const byPlane = {};
  for (const n of nodes) byPlane[n.plane] = (byPlane[n.plane] || 0) + 1;

  const uiProjects = projects.map((p) => {
    const { body: _b, ...rest } = p;
    return rest;
  });

  const brainData = {
    protocol: PROTOCOL,
    specVersion: SPEC_VERSION,
    generatedAt: genManifest.generatedAt,
    generatedPolicy: genManifest.generated_policy,
    currentDevice: { id: currentDevice.id, hostname: currentDevice.hostname },
    devices: devicesConfig.devices || [],
    stats: {
      totalNodes: nodes.length,
      totalLinks: edges.length,
      strongLinks: edges.filter((e) => e.strength === 'strong').length,
      weakLinks: edges.filter((e) => e.strength === 'weak').length,
      lineageLinks: edges.filter((e) => e.strength === 'lineage').length,
      supersedesLinks: edges.filter((e) => e.strength === 'supersedes').length,
      byPlane
    },
    health: {
      openSignals: openSignals.length,
      pendingProposals: pendingProps.length,
      conflicts: conflicts.length,
      stale: staleItems.length,
      findings: scan.findings.length,
      activeProjects: projects.filter((p) => p.status === 'active').length,
      urgentProjects: projects.filter((p) => (p.priority === 'P0' || p.priority === 'P1') && p.status !== 'archived' && p.status !== 'delivered').length,
      openTodos: projects.reduce((acc, p) => acc + (p.todo_stats ? p.todo_stats.open : 0), 0),
      upcomingSchedule: schedule.length,
      dirtyProjects: projects.filter((p) => p.activity && (p.activity.dirty_files || 0) > 0).length,
      generatedStatus: lintReport.generated_status,
      lintOk: lintReport.ok,
      errorCount: lintReport.error_count,
      warningCount: lintReport.warning_count
    },
    entities,
    projects: uiProjects,
    schedule,
    stakeholders,
    factory: {
      signals: signals.map((s) => ({ ...s.meta, path: s.path, body: s.body })),
      proposals: proposals.map((p) => ({ ...p.meta, path: p.path, body: p.body })),
      reviews: reviews.map((r) => ({ ...r.meta, path: r.path, body: r.body })),
      receipts: receipts.map((r) => ({ ...r.meta, path: r.path, body: r.body })),
      timeline,
      conflicts,
      stale: staleItems,
      findings: scan.findings
    },
    lineage,
    bootstraps,
    sleepPackPreview: sleepPack.markdown,
    searchIndex: bm25Index,
    lintReport,
    nodes,
    links: edges
  };

  const jsonPayload = JSON.stringify(brainData).replace(/<\/script>/gi, '<\\/script>');
  const jsOut = `// Auto-generated by build.js — do not edit manually\nwindow.BRAIN_DATA = ${jsonPayload};\n`;
  atomicWriteText(path.join(root, 'brain-data.js'), jsOut);

  return {
    nodes: nodes.length,
    links: edges.length,
    strongLinks: brainData.stats.strongLinks,
    weakLinks: brainData.stats.weakLinks,
    lineageLinks: brainData.stats.lineageLinks,
    supersedesLinks: brainData.stats.supersedesLinks,
    projects: projects.length,
    openSignals: openSignals.length,
    pendingProposals: pendingProps.length,
    indexChars: indexMd.length,
    brainDataBytes: Buffer.byteLength(jsOut, 'utf8'),
    lintOk: lintReport.ok,
    errors: lintReport.errors
  };
}

module.exports = {
  rebuildVault,
  buildCompactIndex
};
