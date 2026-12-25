'use strict';

const fs = require('fs');
const path = require('path');
const { normalizeText, sha256 } = require('./hash');
const {
  walkFiles,
  relPath,
  atomicWriteText,
  scanRecords,
  isVisibleAsOf,
  today
} = require('./model');
const { splitFrontmatter } = require('./yaml-io');

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was', 'one', 'our', 'out',
  'with', 'this', 'that', 'from', 'have', 'been', 'will', 'what', 'when', 'where', 'which', 'into', 'than',
  'yang', 'dan', 'untuk', 'dengan', 'dari', 'pada', 'atau', 'juga', 'ini', 'itu', 'tidak', 'akan', 'bisa',
  'ada', 'adalah', 'dalam', 'ke', 'di', 'sebagai', 'oleh', 'agar'
]);

function lightStem(token) {
  let t = token;
  if (t.length <= 3) return t;
  // English lightweight suffixes
  if (t.endsWith('tions') && t.length > 7) return t.slice(0, -4);
  if (t.endsWith('tion') && t.length > 6) return t.slice(0, -3);
  if (t.endsWith('ment') && t.length > 6) return t.slice(0, -4);
  if (t.endsWith('ing') && t.length > 5) return t.slice(0, -3);
  if (t.endsWith('ies') && t.length > 5) return t.slice(0, -3) + 'y';
  if (t.endsWith('ed') && t.length > 4) return t.slice(0, -2);
  if (t.endsWith('es') && t.length > 4) return t.slice(0, -2);
  if (t.endsWith('s') && !t.endsWith('ss') && t.length > 4) return t.slice(0, -1);
  // Indonesian lightweight affixes
  if (t.endsWith('nya') && t.length > 5) t = t.slice(0, -3);
  if (t.endsWith('kan') && t.length > 5) t = t.slice(0, -3);
  if (t.startsWith('meng') && t.length > 7) t = t.slice(4);
  else if (t.startsWith('ber') && t.length > 6) t = t.slice(3);
  else if (t.startsWith('ter') && t.length > 6) t = t.slice(3);
  return t;
}

function tokenize(text) {
  const norm = normalizeText(text);
  const rawTokens = norm.split(/[^a-z0-9]+/).filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return rawTokens.map(lightStem);
}

function collectSearchableDocs(root) {
  const docs = [];

  function pushMd(rec, defaultType) {
    const meta = rec.meta || {};
    const title = String(meta.title || meta.id || path.basename(rec.path, '.md'));
    const tags = Array.isArray(meta.tags) ? meta.tags : [];
    const entities = meta.entity ? [meta.entity] : (Array.isArray(meta.entities) ? meta.entities : []);
    const summary = String(meta.summary || meta.policy_rule || '');
    const pred = meta.predicate ? `${meta.predicate} ${meta.value ?? ''}` : '';
    const extra = Array.isArray(meta.triggers) ? meta.triggers.join(' ') : '';
    docs.push({
      id: meta.id || rec.path.replace(/\.(md|json|html)$/i, ''),
      path: rec.path,
      type: String(meta.type || defaultType),
      title,
      tags,
      entities,
      trust: meta.trust || (rec.path.startsWith('sources/') ? 'external' : 'internal'),
      status: meta.status || 'active',
      sensitivity: meta.sensitivity || 'internal',
      authoritative: meta.type === 'note' ? false : (meta.authoritative !== false),
      valid_from: meta.valid_from || null,
      valid_until: meta.valid_until || null,
      summary,
      fieldText: {
        title,
        meta: [...tags, ...entities, pred, extra].join(' '),
        summary,
        body: rec.body || ''
      },
      snippet: (summary || rec.body || '').replace(/\s+/g, ' ').slice(0, 220)
    });
  }

  for (const r of scanRecords(root, 'knowledge/projects')) pushMd(r, r.path.endsWith('/project.md') ? 'project' : 'note');
  for (const r of scanRecords(root, 'knowledge/entities', 'entity')) pushMd(r, 'entity');
  for (const r of scanRecords(root, 'knowledge/facts', 'fact')) pushMd(r, 'fact');
  for (const r of scanRecords(root, 'knowledge/events', 'event')) pushMd(r, 'event');
  for (const r of scanRecords(root, 'knowledge/skills', 'skill')) pushMd(r, 'skill');
  for (const r of scanRecords(root, 'knowledge/guidance', 'guidance')) pushMd(r, 'guidance');
  for (const r of scanRecords(root, 'knowledge/decisions', 'decision')) pushMd(r, 'decision');
  for (const r of scanRecords(root, 'agents')) pushMd(r, 'agent');
  for (const r of scanRecords(root, 'sources')) pushMd(r, 'source');

  // knowledge/notes (.md, .json, .html)
  const notesDir = path.join(root, 'knowledge', 'notes');
  if (fs.existsSync(notesDir)) {
    for (const f of walkFiles(notesDir)) {
      const rp = relPath(root, f);
      const raw = fs.readFileSync(f, 'utf8');
      if (f.endsWith('.md')) {
        const { meta, body } = splitFrontmatter(raw);
        pushMd({ path: rp, meta: { ...meta, type: 'note', authoritative: false }, body }, 'note');
      } else if (f.endsWith('.json')) {
        let parsed = {};
        try { parsed = JSON.parse(raw); } catch (_) {}
        docs.push({
          id: rp.replace(/\.json$/i, ''),
          path: rp,
          type: 'note',
          title: parsed.title || path.basename(rp, '.json'),
          tags: Array.isArray(parsed.tags) ? parsed.tags : [],
          entities: Array.isArray(parsed.entities) ? parsed.entities : [],
          trust: 'owner',
          status: 'active',
          sensitivity: parsed.sensitivity || 'internal',
          authoritative: false,
          valid_from: null,
          valid_until: null,
          summary: parsed.summary || `JSON note (${rp})`,
          fieldText: {
            title: parsed.title || path.basename(rp, '.json'),
            meta: (Array.isArray(parsed.tags) ? parsed.tags : []).join(' '),
            summary: parsed.summary || '',
            body: raw.slice(0, 4000)
          },
          snippet: (parsed.summary || raw).replace(/\s+/g, ' ').slice(0, 220)
        });
      } else if (f.endsWith('.html')) {
        const tm = raw.match(/<title>([^<]+)<\/title>/i);
        const title = tm ? tm[1].trim() : path.basename(rp, '.html');
        docs.push({
          id: rp.replace(/\.html$/i, ''),
          path: rp,
          type: 'note',
          title,
          tags: ['html'],
          entities: [],
          trust: 'owner',
          status: 'active',
          sensitivity: 'internal',
          authoritative: false,
          valid_from: null,
          valid_until: null,
          summary: `Interactive HTML note (${rp})`,
          fieldText: { title, meta: 'html', summary: title, body: '' },
          snippet: `Interactive HTML note (${rp})`
        });
      }
    }
  }

  return docs;
}

function buildBm25Index(docs) {
  const weights = { title: 3.0, meta: 2.5, summary: 2.0, body: 1.0 };
  const docEntries = [];
  const df = {};
  let totalLen = 0;

  for (const d of docs) {
    const tf = {};
    let docLen = 0;
    for (const [field, w] of Object.entries(weights)) {
      const toks = tokenize(d.fieldText[field] || '');
      for (const t of toks) {
        tf[t] = (tf[t] || 0) + w;
        docLen += w;
      }
    }
    totalLen += docLen;
    for (const term of Object.keys(tf)) {
      df[term] = (df[term] || 0) + 1;
    }
    docEntries.push({
      id: d.id,
      path: d.path,
      type: d.type,
      title: d.title,
      tags: d.tags,
      entities: d.entities,
      trust: d.trust,
      status: d.status,
      sensitivity: d.sensitivity,
      authoritative: d.authoritative,
      valid_from: d.valid_from,
      valid_until: d.valid_until,
      summary: d.summary,
      snippet: d.snippet,
      len: Math.round(docLen * 100) / 100,
      tf
    });
  }

  const digestSource = docEntries.map((d) => `${d.path}:${d.status}:${d.title}:${d.len}`).join('|');
  return {
    version: '2.0',
    engine: 'pure-js-bm25',
    generatedAt: new Date().toISOString(),
    source_digest: sha256(digestSource),
    docCount: docEntries.length,
    avgDocLen: docEntries.length ? totalLen / docEntries.length : 1,
    df,
    docs: docEntries
  };
}

function scoreBm25(index, query, opts = {}) {
  const qTerms = Array.from(new Set(tokenize(query)));
  const includeNotes = opts.includeNotes !== false;
  const includeSources = Boolean(opts.includeSources);
  const asOf = opts.asOf || null;
  const limit = Number(opts.limit || 20);
  const k1 = 1.5;
  const b = 0.75;
  const N = Math.max(1, index.docCount || (index.docs || []).length);
  const avgdl = Math.max(1, index.avgDocLen || 1);

  const results = [];
  for (const doc of index.docs || []) {
    if (!includeNotes && doc.type === 'note') continue;
    if (!includeSources && doc.type === 'source') continue;
    if (opts.type && doc.type !== opts.type) continue;
    if (opts.trust && doc.trust !== opts.trust) continue;
    if (opts.status && doc.status !== opts.status) continue;
    if (opts.sensitivity && doc.sensitivity !== opts.sensitivity) continue;
    if (asOf) {
      if (!isVisibleAsOf({ path: doc.path, meta: doc }, asOf)) continue;
    } else if (doc.status === 'superseded' || doc.status === 'retracted') {
      if (!opts.includeHistory) continue;
    }

    let score = 0;
    if (qTerms.length === 0) {
      score = doc.type === 'fact' ? 1.0 : 0.8;
    } else {
      for (const term of qTerms) {
        const tf = doc.tf[term] || 0;
        if (!tf) continue;
        const df = (index.df && index.df[term]) || 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (doc.len / avgdl))));
      }
      // Small substring boost for exact title match
      if (normalizeText(doc.title).includes(normalizeText(query))) score += 1.5;
      if (score <= 0) continue;
    }

    // Entity boost if query names an entity
    if (qTerms.some((qt) => (doc.entities || []).some((e) => normalizeText(e).includes(qt)))) {
      score += 0.35;
    }

    results.push({
      id: doc.id,
      path: doc.path,
      type: doc.type,
      title: doc.title,
      tags: doc.tags,
      entities: doc.entities,
      trust: doc.trust,
      status: doc.status,
      sensitivity: doc.sensitivity,
      authoritative: doc.authoritative,
      snippet: doc.snippet,
      score: Math.round(score * 1000) / 1000
    });
  }

  results.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return results.slice(0, limit);
}

function cosineSim(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

async function fetchOllamaEmbedding(text, { endpoint, model }) {
  const res = await fetch(`${endpoint.replace(/\/+$/, '')}/api/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, prompt: String(text).slice(0, 4000) })
  });
  if (!res.ok) {
    throw new Error(`Ollama embeddings HTTP ${res.status}`);
  }
  const json = await res.json();
  if (!Array.isArray(json.embedding)) {
    throw new Error('Invalid Ollama embedding response');
  }
  return json.embedding;
}

function detectSqliteFts5() {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE VIRTUAL TABLE _t USING fts5(a)');
    db.close();
    return true;
  } catch (_) {
    return false;
  }
}

async function buildSearchIndex(root, opts = {}) {
  const docs = collectSearchableDocs(root);
  const index = buildBm25Index(docs);
  index.fts5_available = detectSqliteFts5();

  const outRel = '_generated/indexes/search-index.json';
  if (!opts.readOnly) {
    atomicWriteText(path.join(root, outRel), JSON.stringify(index));
  }

  let embeddingsStatus = 'skipped';
  if (opts.embeddings && !opts.readOnly) {
    const endpoint = opts.ollamaUrl || process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
    const model = opts.embeddingModel || process.env.BREPO_EMBED_MODEL || 'nomic-embed-text';
    const vectors = {};
    for (const d of docs) {
      const embText = `${d.title}\n${d.summary}\n${d.fieldText.meta}\n${d.fieldText.body}`.slice(0, 3000);
      vectors[d.path] = await fetchOllamaEmbedding(embText, { endpoint, model });
    }
    const embPayload = {
      model,
      generatedAt: new Date().toISOString(),
      source_digest: index.source_digest,
      vectors
    };
    atomicWriteText(path.join(root, '_generated/indexes/embeddings.json'), JSON.stringify(embPayload));
    embeddingsStatus = `built (${Object.keys(vectors).length} vectors, ${model})`;
  }

  return {
    path: outRel,
    docCount: index.docCount,
    source_digest: index.source_digest,
    fts5_available: index.fts5_available,
    embeddings: embeddingsStatus,
    index
  };
}

function loadOrBuildIndex(root, { noAutoBuild = false, readOnly = false } = {}) {
  const idxPath = path.join(root, '_generated/indexes/search-index.json');
  const currentDocs = collectSearchableDocs(root);
  const freshIndex = buildBm25Index(currentDocs);

  if (fs.existsSync(idxPath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
      if (cached.source_digest === freshIndex.source_digest) {
        return cached;
      }
    } catch (_) {}
  }

  if (!noAutoBuild && !readOnly) {
    try {
      atomicWriteText(idxPath, JSON.stringify(freshIndex));
    } catch (_) {}
  }
  return freshIndex;
}

async function searchHybrid(root, query, opts = {}) {
  const index = loadOrBuildIndex(root, { noAutoBuild: opts.noAutoBuild, readOnly: opts.readOnly });
  const bm25Hits = scoreBm25(index, query, { ...opts, limit: Number(opts.limit || 20) * 2 });
  const limit = Number(opts.limit || 20);

  if (!opts.hybrid) {
    return {
      engine: 'bm25',
      fts5_available: Boolean(index.fts5_available),
      as_of: opts.asOf || today(),
      results: bm25Hits.slice(0, limit)
    };
  }

  const embPath = path.join(root, '_generated/indexes/embeddings.json');
  if (!fs.existsSync(embPath)) {
    return {
      engine: 'bm25 (embeddings not built; run index build --embeddings)',
      fts5_available: Boolean(index.fts5_available),
      results: bm25Hits.slice(0, limit)
    };
  }

  let embData;
  try {
    embData = JSON.parse(fs.readFileSync(embPath, 'utf8'));
  } catch (_) {
    return { engine: 'bm25', results: bm25Hits.slice(0, limit) };
  }

  let queryVec = null;
  try {
    const endpoint = opts.ollamaUrl || process.env.OLLAMA_HOST || 'http://127.0.0.1:11434';
    queryVec = await fetchOllamaEmbedding(query, { endpoint, model: embData.model || 'nomic-embed-text' });
  } catch (_) {
    return { engine: 'bm25 (Ollama unreachable)', results: bm25Hits.slice(0, limit) };
  }

  // Cosine ranking respecting privacy filters
  const allowedPaths = new Set(scoreBm25(index, '', { ...opts, limit: 10000 }).map((d) => d.path));
  const vecRanked = [];
  for (const [docPath, vec] of Object.entries(embData.vectors || {})) {
    if (!allowedPaths.has(docPath)) continue;
    const sim = cosineSim(queryVec, vec);
    if (sim > 0) vecRanked.push({ path: docPath, sim });
  }
  vecRanked.sort((a, b) => b.sim - a.sim);

  // Reciprocal Rank Fusion (RRF)
  const k = 60;
  const rrfScores = new Map();
  const docByPath = new Map((index.docs || []).map((d) => [d.path, d]));

  bm25Hits.forEach((h, i) => {
    rrfScores.set(h.path, (rrfScores.get(h.path) || 0) + 1 / (k + i + 1));
  });
  vecRanked.slice(0, limit * 2).forEach((v, i) => {
    rrfScores.set(v.path, (rrfScores.get(v.path) || 0) + 1 / (k + i + 1));
  });

  const fused = Array.from(rrfScores.entries())
    .map(([p, score]) => {
      const d = docByPath.get(p);
      return d ? {
        id: d.id,
        path: d.path,
        type: d.type,
        title: d.title,
        tags: d.tags,
        entities: d.entities,
        trust: d.trust,
        status: d.status,
        sensitivity: d.sensitivity,
        authoritative: d.authoritative,
        snippet: d.snippet,
        score: Math.round(score * 10000) / 10000
      } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return {
    engine: 'bm25+ollama-rrf',
    model: embData.model,
    results: fused
  };
}

module.exports = {
  tokenize,
  collectSearchableDocs,
  buildBm25Index,
  scoreBm25,
  detectSqliteFts5,
  buildSearchIndex,
  searchHybrid
};
