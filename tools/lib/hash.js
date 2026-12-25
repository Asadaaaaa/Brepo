'use strict';

const crypto = require('crypto');

function canonicalize(value) {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  const sorted = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] !== undefined) {
      sorted[key] = canonicalize(value[key]);
    }
  }
  return sorted;
}

function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

function sha256(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input ?? ''), 'utf8');
  return 'sha256:' + crypto.createHash('sha256').update(buf).digest('hex');
}

function shortHash(input, len = 8) {
  const raw = Buffer.isBuffer(input) ? input : Buffer.from(String(input ?? ''), 'utf8');
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, len);
}

function computeProposalHash(proposal) {
  return sha256(
    canonicalJson({
      title: proposal.title || '',
      namespace: proposal.namespace || '',
      proposer_id: proposal.proposer_id || '',
      ops: Array.isArray(proposal.ops) ? proposal.ops : [],
      resolves_signals: Array.isArray(proposal.resolves_signals) ? [...proposal.resolves_signals].sort() : []
    })
  );
}

function normalizeText(str) {
  return String(str ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function slugify(str) {
  const base = normalizeText(str)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'item';
}

module.exports = {
  canonicalize,
  canonicalJson,
  sha256,
  shortHash,
  computeProposalHash,
  normalizeText,
  slugify
};
