'use strict';

const path = require('path');
const { normalizeText } = require('./hash');
const {
  today,
  loadEntities,
  resolveEntityId,
  scanRecords,
  isActiveHead,
  isVisibleAsOf,
  extractWikilinks
} = require('./model');

function queryFacts(root, opts = {}) {
  const entities = loadEntities(root);
  const targetEntity = opts.entity ? (resolveEntityId(entities, opts.entity) || normalizeText(opts.entity)) : null;
  const targetPred = opts.predicate ? normalizeText(opts.predicate) : null;
  const asOf = opts.asOf || null;

  const all = scanRecords(root, 'knowledge/facts', 'fact');
  return all
    .filter((r) => {
      if (targetEntity && normalizeText(r.meta.entity) !== targetEntity) return false;
      if (targetPred && normalizeText(r.meta.predicate) !== targetPred) return false;
      if (opts.includeHistory) return true;
      if (asOf) return isVisibleAsOf(r, asOf);
      return isActiveHead(r);
    })
    .map((r) => ({
      id: r.meta.id,
      path: r.path,
      entity: r.meta.entity,
      predicate: r.meta.predicate,
      value: r.meta.value,
      status: r.meta.status,
      trust: r.meta.trust,
      confidence: r.meta.confidence ?? null,
      valid_from: r.meta.valid_from || null,
      valid_until: r.meta.valid_until || null,
      pinned: Boolean(r.meta.pinned),
      sensitivity: r.meta.sensitivity || 'internal',
      supersedes: r.meta.supersedes || null,
      derived_from: r.meta.derived_from || []
    }));
}

function querySkills(root, opts = {}) {
  const trig = opts.trigger ? normalizeText(opts.trigger) : null;
  const domain = opts.domain ? normalizeText(opts.domain) : null;
  return scanRecords(root, 'knowledge/skills', 'skill')
    .filter(isActiveHead)
    .filter((r) => {
      if (domain && normalizeText(r.meta.domain) !== domain) return false;
      if (trig) {
        const hay = normalizeText([
          r.meta.title,
          r.meta.slug,
          r.meta.summary,
          ...(Array.isArray(r.meta.triggers) ? r.meta.triggers : []),
          ...(Array.isArray(r.meta.tags) ? r.meta.tags : [])
        ].join(' '));
        return hay.includes(trig);
      }
      return true;
    })
    .map((r) => ({
      id: r.meta.id,
      slug: r.meta.slug,
      title: r.meta.title,
      path: r.path,
      domain: r.meta.domain,
      version: r.meta.version,
      triggers: r.meta.triggers || [],
      verification: r.meta.verification || [],
      trust: r.meta.trust,
      summary: r.meta.summary || ''
    }));
}

function queryGuidance(root, opts = {}) {
  const scope = opts.scope ? normalizeText(opts.scope) : null;
  const priority = opts.priority ? normalizeText(opts.priority) : null;
  return scanRecords(root, 'knowledge/guidance', 'guidance')
    .filter(isActiveHead)
    .filter((r) => {
      const recScope = normalizeText(r.meta.scope || 'all');
      if (scope && recScope !== 'all' && recScope !== scope) return false;
      if (priority && normalizeText(r.meta.priority) !== priority) return false;
      return true;
    })
    .map((r) => ({
      id: r.meta.id,
      slug: r.meta.slug,
      title: r.meta.title,
      path: r.path,
      scope: r.meta.scope || 'all',
      priority: r.meta.priority || 'normal',
      policy_rule: r.meta.policy_rule || '',
      anti_patterns: r.meta.anti_patterns || [],
      trust: r.meta.trust
    }));
}

function queryDecisions(root, opts = {}) {
  const domain = opts.domain ? normalizeText(opts.domain) : null;
  const asOf = opts.asOf || null;
  return scanRecords(root, 'knowledge/decisions', 'decision')
    .filter((r) => (asOf ? isVisibleAsOf(r, asOf) : isActiveHead(r)))
    .filter((r) => !domain || normalizeText(r.meta.domain) === domain)
    .map((r) => ({
      id: r.meta.id,
      title: r.meta.title,
      path: r.path,
      status: r.meta.status,
      decided_at: r.meta.decided_at,
      domain: r.meta.domain,
      summary: r.meta.summary || '',
      derived_from: r.meta.derived_from || []
    }));
}

function buildLineageMap(root) {
  const sources = scanRecords(root, 'sources');
  const signals = scanRecords(root, 'factory/signals', 'signal');
  const proposals = scanRecords(root, 'factory/proposals', 'proposal');
  const reviews = scanRecords(root, 'factory/reviews', 'review');
  const receipts = scanRecords(root, 'factory/receipts', 'receipt');
  const knowledge = [
    ...scanRecords(root, 'knowledge/facts', 'fact'),
    ...scanRecords(root, 'knowledge/skills', 'skill'),
    ...scanRecords(root, 'knowledge/guidance', 'guidance'),
    ...scanRecords(root, 'knowledge/decisions', 'decision'),
    ...scanRecords(root, 'knowledge/events', 'event')
  ];

  const byPath = new Map();
  const byId = new Map();
  for (const r of [...sources, ...signals, ...proposals, ...reviews, ...receipts, ...knowledge]) {
    byPath.set(r.path, r);
    if (r.meta.id) byId.set(String(r.meta.id), r);
    if (r.meta.slug) byId.set(String(r.meta.slug), r);
  }

  return { byPath, byId, signals, proposals, reviews, receipts, knowledge };
}

function queryWhy(root, typeArg, idArg) {
  const ctx = buildLineageMap(root);
  const query = String(idArg || typeArg || '').trim();
  const record = ctx.byId.get(query) || ctx.byPath.get(query) ||
    ctx.knowledge.find((r) => path.basename(r.path, '.md') === query || (r.meta.slug === query && (!typeArg || r.meta.type === typeArg)));

  if (!record) {
    return { found: false, query, chain: [] };
  }

  const visited = new Set();
  const chain = [];
  const queue = [{ rec: record, relation: 'target', depth: 0 }];

  while (queue.length) {
    const { rec, relation, depth } = queue.shift();
    if (!rec || visited.has(rec.path) || depth > 6) continue;
    visited.add(rec.path);
    chain.push({
      depth,
      relation,
      type: rec.meta.type || 'source',
      id: rec.meta.id || rec.path,
      path: rec.path,
      title: rec.meta.title || rec.meta.summary || rec.meta.id || rec.path,
      status: rec.meta.status || 'active',
      trust: rec.meta.trust || null
    });

    const m = rec.meta || {};
    // derived_from
    for (const ref of Array.isArray(m.derived_from) ? m.derived_from : []) {
      const target = ctx.byPath.get(String(ref)) || ctx.byId.get(String(ref));
      if (target) queue.push({ rec: target, relation: 'derived_from', depth: depth + 1 });
    }
    // supersedes
    if (m.supersedes) {
      const prev = ctx.byPath.get(String(m.supersedes));
      if (prev) queue.push({ rec: prev, relation: 'supersedes', depth: depth + 1 });
    }
    // receipt -> proposal, reviews, signals
    if (m.type === 'receipt') {
      if (m.proposal_id && ctx.byId.has(m.proposal_id)) {
        queue.push({ rec: ctx.byId.get(m.proposal_id), relation: 'published_proposal', depth: depth + 1 });
      }
      for (const rid of Array.isArray(m.review_ids) ? m.review_ids : []) {
        if (ctx.byId.has(rid)) queue.push({ rec: ctx.byId.get(rid), relation: 'approved_by_review', depth: depth + 1 });
      }
      for (const sid of Array.isArray(m.resolved_signals) ? m.resolved_signals : []) {
        if (ctx.byId.has(sid)) queue.push({ rec: ctx.byId.get(sid), relation: 'resolved_signal', depth: depth + 1 });
      }
    }
    // proposal -> reviews, signals, evidence
    if (m.type === 'proposal') {
      for (const rid of Array.isArray(m.review_ids) ? m.review_ids : []) {
        if (ctx.byId.has(rid)) queue.push({ rec: ctx.byId.get(rid), relation: 'review', depth: depth + 1 });
      }
      for (const sid of Array.isArray(m.resolves_signals) ? m.resolves_signals : []) {
        if (ctx.byId.has(sid)) queue.push({ rec: ctx.byId.get(sid), relation: 'resolves_signal', depth: depth + 1 });
      }
    }
    // signal -> evidence
    if (m.type === 'signal') {
      for (const ev of Array.isArray(m.evidence) ? m.evidence : []) {
        if (ctx.byPath.has(String(ev))) queue.push({ rec: ctx.byPath.get(String(ev)), relation: 'evidence', depth: depth + 1 });
      }
    }
  }

  return { found: true, query, target: record.path, chain };
}

function queryGraph(root, startQuery, opts = {}) {
  const depthLimit = Math.max(1, Number(opts.depth || 2));
  const asOf = opts.asOf || null;
  const toQuery = opts.to ? String(opts.to).trim() : null;

  const entities = loadEntities(root);
  const all = [
    ...scanRecords(root, 'sources'),
    ...scanRecords(root, 'knowledge/facts', 'fact'),
    ...scanRecords(root, 'knowledge/events', 'event'),
    ...scanRecords(root, 'knowledge/skills', 'skill'),
    ...scanRecords(root, 'knowledge/guidance', 'guidance'),
    ...scanRecords(root, 'knowledge/decisions', 'decision'),
    ...scanRecords(root, 'knowledge/notes').filter((r) => r.path.endsWith('.md')),
    ...scanRecords(root, 'agents')
  ].filter((r) => !asOf || r.path.startsWith('sources/') || r.path.startsWith('agents/') || isVisibleAsOf(r, asOf));

  const adj = new Map();
  function addLink(a, b, kind) {
    if (!a || !b || a === b) return;
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    if (!adj.get(a).some((e) => e.to === b && e.kind === kind)) adj.get(a).push({ to: b, kind });
    if (!adj.get(b).some((e) => e.to === a && e.kind === kind)) adj.get(b).push({ to: a, kind });
  }

  const bySlug = new Map();
  for (const r of all) {
    bySlug.set(r.path, r.path);
    if (r.meta.id) bySlug.set(String(r.meta.id), r.path);
    if (r.meta.slug) bySlug.set(String(r.meta.slug), r.path);
    bySlug.set(path.basename(r.path, '.md'), r.path);
  }
  for (const e of entities) {
    bySlug.set(e.id, `entity:${e.id}`);
  }

  for (const r of all) {
    const key = r.meta.id || r.path;
    const m = r.meta || {};
    if (m.entity) addLink(key, `entity:${m.entity}`, 'about');
    for (const ent of Array.isArray(m.entities) ? m.entities : []) {
      addLink(key, `entity:${ent}`, 'mentions');
    }
    for (const ref of [...(Array.isArray(m.links) ? m.links : []), ...extractWikilinks(r.body)]) {
      const targetPath = bySlug.get(String(ref));
      if (targetPath) addLink(key, targetPath, 'link');
    }
    for (const ref of Array.isArray(m.derived_from) ? m.derived_from : []) {
      addLink(key, String(ref), 'derived_from');
    }
    if (m.supersedes) addLink(key, String(m.supersedes), 'supersedes');
  }

  function resolveStart(q) {
    const entId = resolveEntityId(entities, q);
    if (entId) return `entity:${entId}`;
    if (adj.has(q)) return q;
    for (const r of all) {
      if (r.meta.id === q || r.meta.slug === q || r.path === q || path.basename(r.path, '.md') === q) {
        return r.meta.id || r.path;
      }
    }
    return q;
  }

  const startNode = resolveStart(startQuery);
  const targetNode = toQuery ? resolveStart(toQuery) : null;

  if (!adj.has(startNode)) {
    return { start: startNode, as_of: asOf || today(), found: false, nodes: [], edges: [], shortest_path: null };
  }

  const visited = new Map([[startNode, 0]]);
  const parent = new Map();
  const queue = [startNode];
  const edges = [];

  while (queue.length) {
    const curr = queue.shift();
    const d = visited.get(curr);
    if (d >= depthLimit && !targetNode) continue;
    if (d >= 8) continue;
    for (const edge of adj.get(curr) || []) {
      if (!targetNode || d < depthLimit) {
        edges.push({ from: curr, to: edge.to, kind: edge.kind });
      }
      if (!visited.has(edge.to)) {
        visited.set(edge.to, d + 1);
        parent.set(edge.to, curr);
        if (targetNode && edge.to === targetNode) {
          queue.length = 0;
          break;
        }
        queue.push(edge.to);
      }
    }
  }

  let shortestPath = null;
  if (targetNode && visited.has(targetNode)) {
    shortestPath = [];
    let cur = targetNode;
    while (cur !== undefined) {
      shortestPath.unshift(cur);
      cur = parent.get(cur);
    }
  }

  return {
    start: startNode,
    target: targetNode,
    as_of: asOf || today(),
    found: true,
    nodes: Array.from(visited.entries()).map(([id, depth]) => ({ id, depth })),
    edges,
    shortest_path: shortestPath
  };
}

module.exports = {
  queryFacts,
  querySkills,
  queryGuidance,
  queryDecisions,
  buildLineageMap,
  queryWhy,
  queryGraph
};
