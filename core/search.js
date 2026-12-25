(function (global) {
  'use strict';

  const STOP_WORDS = new Set([
    'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was', 'one', 'our', 'out',
    'with', 'this', 'that', 'from', 'have', 'been', 'will', 'what', 'when', 'where', 'which', 'into', 'than',
    'yang', 'dan', 'untuk', 'dengan', 'dari', 'pada', 'atau', 'juga', 'ini', 'itu', 'tidak', 'akan', 'bisa',
    'ada', 'adalah', 'dalam', 'ke', 'di', 'sebagai', 'oleh', 'agar'
  ]);

  function normalizeText(str) {
    return String(str == null ? '' : str)
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function lightStem(token) {
    let t = token;
    if (t.length <= 3) return t;
    if (t.endsWith('tions') && t.length > 7) return t.slice(0, -4);
    if (t.endsWith('tion') && t.length > 6) return t.slice(0, -3);
    if (t.endsWith('ment') && t.length > 6) return t.slice(0, -4);
    if (t.endsWith('ing') && t.length > 5) return t.slice(0, -3);
    if (t.endsWith('ies') && t.length > 5) return t.slice(0, -3) + 'y';
    if (t.endsWith('ed') && t.length > 4) return t.slice(0, -2);
    if (t.endsWith('es') && t.length > 4) return t.slice(0, -2);
    if (t.endsWith('s') && !t.endsWith('ss') && t.length > 4) return t.slice(0, -1);
    if (t.endsWith('nya') && t.length > 5) t = t.slice(0, -3);
    if (t.endsWith('kan') && t.length > 5) t = t.slice(0, -3);
    if (t.startsWith('meng') && t.length > 7) t = t.slice(4);
    else if (t.startsWith('ber') && t.length > 6) t = t.slice(3);
    else if (t.startsWith('ter') && t.length > 6) t = t.slice(3);
    return t;
  }

  function tokenize(text) {
    return normalizeText(text)
      .split(/[^a-z0-9]+/)
      .filter(function (t) { return t.length >= 2 && !STOP_WORDS.has(t); })
      .map(lightStem);
  }

  function isVisibleAsOf(doc, asOf) {
    if (!asOf) return true;
    const status = String(doc.status || 'active').toLowerCase();
    const vf = doc.valid_from ? String(doc.valid_from).slice(0, 10) : null;
    const vu = doc.valid_until ? String(doc.valid_until).slice(0, 10) : null;
    if (status === 'retracted' && (!vu || asOf >= vu)) return false;
    if (vf && asOf < vf) return false;
    if (vu && asOf >= vu) return false;
    if (!vf && !vu) {
      return status !== 'superseded' && status !== 'retracted';
    }
    return true;
  }

  function search(index, query, opts) {
    opts = opts || {};
    if (!index || !Array.isArray(index.docs)) return [];

    const q = String(query || '').trim();
    const qTerms = Array.from(new Set(tokenize(q)));
    const qNorm = normalizeText(q);
    const includeNotes = opts.includeNotes !== false;
    const includeSources = Boolean(opts.includeSources);
    const includeHistory = Boolean(opts.includeHistory || opts.asOf);
    const limit = opts.limit || 40;
    const N = Math.max(1, index.docCount || index.docs.length);
    const avgdl = Math.max(1, index.avgDocLen || 1);
    const k1 = 1.5;
    const b = 0.75;

    const results = [];
    for (let i = 0; i < index.docs.length; i++) {
      const doc = index.docs[i];
      if (!includeNotes && doc.type === 'note') continue;
      if (!includeSources && doc.type === 'source') continue;
      if (opts.type && doc.type !== opts.type) continue;
      if (opts.trust && doc.trust !== opts.trust) continue;
      if (opts.status && doc.status !== opts.status) continue;
      if (opts.sensitivity && doc.sensitivity !== opts.sensitivity) continue;
      if (opts.tag && !(doc.tags || []).includes(opts.tag)) continue;

      if (opts.asOf) {
        if (!isVisibleAsOf(doc, opts.asOf)) continue;
      } else if (!includeHistory && (doc.status === 'superseded' || doc.status === 'retracted')) {
        continue;
      }

      let score = 0;
      if (qTerms.length === 0 && !qNorm) {
        score = doc.type === 'fact' ? 1.0 : 0.8;
      } else {
        for (let t = 0; t < qTerms.length; t++) {
          const term = qTerms[t];
          const tf = (doc.tf && doc.tf[term]) || 0;
          if (!tf) continue;
          const df = (index.df && index.df[term]) || 0;
          const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
          score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (doc.len / avgdl))));
        }
        if (qNorm && normalizeText(doc.title).includes(qNorm)) score += 1.5;
        if (qNorm && normalizeText(doc.path).includes(qNorm)) score += 0.9;
        if (score <= 0) continue;
      }

      if (qTerms.some(function (qt) {
        return (doc.entities || []).some(function (e) { return normalizeText(e).includes(qt); });
      })) {
        score += 0.35;
      }

      results.push({
        id: doc.id,
        path: doc.path,
        type: doc.type,
        title: doc.title,
        tags: doc.tags || [],
        entities: doc.entities || [],
        trust: doc.trust,
        status: doc.status,
        sensitivity: doc.sensitivity,
        authoritative: doc.authoritative,
        snippet: doc.snippet || '',
        score: Math.round(score * 100) / 100
      });
    }

    results.sort(function (a, b) {
      return b.score - a.score || a.title.localeCompare(b.title);
    });
    return results.slice(0, limit);
  }

  global.BrepoSearch = {
    normalizeText,
    tokenize,
    isVisibleAsOf,
    search
  };
})(window);
