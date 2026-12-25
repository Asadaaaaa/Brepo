'use strict';

const fs = require('fs');
const path = require('path');
const { sha256, computeProposalHash } = require('./hash');
const {
  walkFiles,
  relPath,
  loadSchemas,
  loadManifest,
  loadPrivacyPolicy,
  effectiveProjectPrivacy,
  scanRecords
} = require('./model');

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico', '.pdf', '.zip', '.tar', '.gz',
  '.mp4', '.mov', '.mkv', '.avi', '.mxf', '.mp3', '.wav', '.psd', '.psb', '.aep', '.prproj',
  '.docx', '.xlsx', '.pptx', '.exe', '.dll', '.so', '.dylib', '.apk', '.aab', '.jar', '.sqlite', '.db'
]);

const SECRET_PATTERNS = [
  { name: 'GitHub Token', regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { name: 'GitHub Fine-Grained PAT', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { name: 'OpenAI API Key', regex: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { name: 'Google API Key', regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'PEM Private Key', regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ }
];

function lintVault(root, opts = {}) {
  const strict = Boolean(opts.strict);
  const forgiving = Boolean(opts.forgiving);
  const errors = [];
  const warnings = [];
  const manifest = loadManifest(root);
  const schemas = loadSchemas(root);

  function checkRequired(rec, schemaName) {
    const schema = schemas[schemaName];
    if (!schema || !Array.isArray(schema.required)) return;
    for (const key of schema.required) {
      if (rec.meta[key] === undefined || rec.meta[key] === null || rec.meta[key] === '') {
        errors.push(`[schema:${schemaName}] ${rec.path} missing required field "${key}"`);
      }
    }
    if (Array.isArray(schema.allowed_status) && rec.meta.status && !schema.allowed_status.includes(rec.meta.status)) {
      errors.push(`[schema:${schemaName}] ${rec.path} has invalid status "${rec.meta.status}"`);
    }
    if (Array.isArray(schema.allowed_trust) && rec.meta.trust && !schema.allowed_trust.includes(rec.meta.trust)) {
      errors.push(`[schema:${schemaName}] ${rec.path} has invalid trust "${rec.meta.trust}"`);
    }
  }

  // 1. Validate canonical records
  for (const r of scanRecords(root, 'knowledge/facts', 'fact')) checkRequired(r, 'fact');
  for (const r of scanRecords(root, 'knowledge/events', 'event')) checkRequired(r, 'event');
  for (const r of scanRecords(root, 'knowledge/skills', 'skill')) checkRequired(r, 'skill');
  for (const r of scanRecords(root, 'knowledge/guidance', 'guidance')) checkRequired(r, 'guidance');
  for (const r of scanRecords(root, 'knowledge/decisions', 'decision')) checkRequired(r, 'decision');

  // Entity registry (supports per-file knowledge/entities/*.md or legacy entities.md)
  const entDir = path.join(root, 'knowledge/entities');
  const entLegacy = path.join(root, 'knowledge/entities.md');
  if (!fs.existsSync(entDir) && !fs.existsSync(entLegacy)) {
    warnings.push('[entities] knowledge/entities/ directory is missing.');
  }
  for (const r of scanRecords(root, 'knowledge/entities', 'entity')) checkRequired(r, 'entity');

  // Project dossiers + flexible privacy.yaml enforcement
  const privacy = loadPrivacyPolicy(root);
  const projectRecords = scanRecords(root, 'knowledge/projects', 'project');
  const projectPrivacyBySlug = new Map();
  for (const pr of projectRecords) {
    if (!pr.path.endsWith('/project.md')) continue;
    checkRequired(pr, 'project');
    const schema = schemas.project;
    if (schema) {
      if (Array.isArray(schema.allowed_category) && pr.meta.category && !schema.allowed_category.includes(pr.meta.category)) {
        errors.push(`[schema:project] ${pr.path} has invalid category "${pr.meta.category}"`);
      }
      if (Array.isArray(schema.allowed_ownership) && pr.meta.ownership && !schema.allowed_ownership.includes(pr.meta.ownership)) {
        errors.push(`[schema:project] ${pr.path} has invalid ownership "${pr.meta.ownership}"`);
      }
      if (Array.isArray(schema.allowed_priority) && pr.meta.priority && !schema.allowed_priority.includes(pr.meta.priority)) {
        errors.push(`[schema:project] ${pr.path} has invalid priority "${pr.meta.priority}"`);
      }
      if (Array.isArray(schema.allowed_privacy_mode) && pr.meta.privacy_mode && !schema.allowed_privacy_mode.includes(pr.meta.privacy_mode)) {
        errors.push(`[schema:project] ${pr.path} has invalid privacy_mode "${pr.meta.privacy_mode}"`);
      }
    }
    const eff = effectiveProjectPrivacy(privacy, pr.meta);
    projectPrivacyBySlug.set(String(pr.meta.slug || '').toLowerCase(), eff);
    if (eff.commercial === 'omit' && pr.meta.commercial && pr.meta.commercial.pricing !== null && pr.meta.commercial.pricing !== undefined) {
      errors.push(`[privacy] ${pr.path} stores commercial.pricing while privacy.yaml sets commercial: omit for "${pr.meta.ownership}".`);
    }
    if (eff.privacy_mode === 'minimal' && pr.meta.activity && (pr.meta.activity.recent_commits || pr.meta.activity.recent_files || pr.meta.activity.last_commit_msg)) {
      errors.push(`[privacy] ${pr.path} leaks commit messages/filenames while privacy_mode is minimal.`);
    }
  }

  // Enforce minimal privacy mode in per-device activity files
  const actDir = path.join(root, 'factory/activity');
  if (fs.existsSync(actDir)) {
    for (const f of walkFiles(actDir, { exts: new Set(['.json']) })) {
      const rp = relPath(root, f);
      try {
        const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
        for (const [slug, snap] of Object.entries(parsed.projects || {})) {
          const eff = projectPrivacyBySlug.get(slug.toLowerCase());
          if (eff && eff.privacy_mode === 'minimal' && snap && (snap.recent_commits || snap.recent_files || snap.last_commit_msg)) {
            errors.push(`[privacy] ${rp} leaks commit messages/filenames for minimal-privacy project "${slug}".`);
          }
        }
      } catch (err) {
        errors.push(`[activity] Invalid JSON in ${rp}: ${err.message}`);
      }
    }
  }

  // Ensure root /projects/ is gitignored (without accidentally ignoring knowledge/projects/)
  const giPath = path.join(root, '.gitignore');
  if (fs.existsSync(giPath)) {
    const giRaw = fs.readFileSync(giPath, 'utf8');
    if (!/^\/?projects\/?\s*$/m.test(giRaw)) {
      errors.push('[security] .gitignore must ignore /projects/ so project code never enters Brepo/MyBrepo Git.');
    }
    if (/^projects\/?\s*$/m.test(giRaw)) {
      warnings.push('[security] Use root-anchored /projects/ in .gitignore so knowledge/projects/ stays tracked.');
    }
  } else {
    warnings.push('[security] .gitignore is missing.');
  }

  // Notes must enforce authoritative: false
  for (const r of scanRecords(root, 'knowledge/notes').filter((x) => x.path.endsWith('.md'))) {
    if (r.meta.authoritative !== false) {
      const msg = `[note] ${r.path} must set authoritative: false.`;
      if (forgiving) warnings.push(msg);
      else errors.push(msg);
    }
  }

  // 2. Governance invariants: signals, proposals, reviews, receipts
  for (const s of scanRecords(root, 'factory/signals', 'signal')) checkRequired(s, 'signal');

  const proposals = scanRecords(root, 'factory/proposals', 'proposal');
  const propMap = new Map();
  for (const p of proposals) {
    checkRequired(p, 'proposal');
    propMap.set(p.meta.id, p);
    if (!Array.isArray(p.meta.ops) || p.meta.ops.length === 0) {
      errors.push(`[governance] Proposal ${p.path} has empty ops (use factory/signals/ for diagnostics).`);
    }
    const expectedHash = computeProposalHash(p.meta);
    if (p.meta.content_hash !== expectedHash) {
      errors.push(`[integrity] Proposal ${p.path} content_hash mismatch (expected ${expectedHash}, found ${p.meta.content_hash}).`);
    }
  }

  const reviews = scanRecords(root, 'factory/reviews', 'review');
  for (const rv of reviews) {
    checkRequired(rv, 'review');
    const prop = propMap.get(rv.meta.proposal_id);
    if (!prop) {
      warnings.push(`[governance] Review ${rv.path} references missing proposal "${rv.meta.proposal_id}".`);
      continue;
    }
    if (!manifest.settings?.self_approval_allowed && rv.meta.reviewer_id === prop.meta.proposer_id) {
      errors.push(`[governance] Self-approval violation in ${rv.path}: reviewer equals proposer (${rv.meta.reviewer_id}).`);
    }
    if (rv.meta.proposal_content_hash !== prop.meta.content_hash) {
      errors.push(`[integrity] Review ${rv.path} hash does not match proposal ${prop.meta.id}.`);
    }
  }

  for (const rc of scanRecords(root, 'factory/receipts', 'receipt')) checkRequired(rc, 'receipt');

  // 3. Check _generated/ SHA-256 manifest integrity
  const genManifestPath = path.join(root, '_generated/manifest.json');
  let generatedStatus = 'missing';
  if (!fs.existsSync(genManifestPath)) {
    const msg = '[generated] _generated/manifest.json missing; run node build.js.';
    if (strict && manifest.settings?.require_generated_clean) errors.push(msg);
    else warnings.push(msg);
  } else {
    generatedStatus = 'clean';
    try {
      const gm = JSON.parse(fs.readFileSync(genManifestPath, 'utf8'));
      for (const [rp, recordedDigest] of Object.entries(gm.files || {})) {
        const full = path.join(root, rp);
        if (!fs.existsSync(full)) {
          generatedStatus = 'drift';
          errors.push(`[generated] Missing derived file: ${rp}`);
          continue;
        }
        const actual = sha256(fs.readFileSync(full));
        if (actual !== recordedDigest) {
          generatedStatus = 'drift';
          errors.push(`[generated] SHA-256 mismatch on ${rp} (derived file was hand-edited or stale).`);
        }
      }
    } catch (err) {
      generatedStatus = 'drift';
      errors.push(`[generated] Invalid _generated/manifest.json: ${err.message}`);
    }
  }

  // 4. Secret scanner & binary/size guard across tracked content planes
  const maxBytes = Number(manifest.settings?.max_tracked_file_bytes || 524288);
  const scanDirs = ['sources', 'knowledge', 'factory', 'agents', 'logs'];
  for (const dir of scanDirs) {
    const fullDir = path.join(root, dir);
    if (!fs.existsSync(fullDir)) continue;
    for (const f of walkFiles(fullDir, { exts: null })) {
      const rp = relPath(root, f);
      if (rp.startsWith('factory/_staging/')) continue;
      const ext = path.extname(rp).toLowerCase();
      if (BINARY_EXTS.has(ext)) {
        errors.push(`[size-guard] Binary file ${rp} should stay in projects/ or assets/, not tracked knowledge planes.`);
        continue;
      }
      const stat = fs.statSync(f);
      if (stat.size > maxBytes) {
        errors.push(`[size-guard] ${rp} exceeds max_tracked_file_bytes (${stat.size} > ${maxBytes}).`);
      }
      if (['.md', '.json', '.yaml', '.yml', '.html'].includes(ext)) {
        const content = fs.readFileSync(f, 'utf8');
        for (const pat of SECRET_PATTERNS) {
          if (pat.regex.test(content)) {
            errors.push(`[security] Possible secret detected (${pat.name}) in ${rp}. Redact with [REDACTED_SECRET].`);
          }
        }
      }
    }
  }

  const ok = strict ? (errors.length === 0) : errors.length === 0;
  return {
    ok,
    mode: forgiving ? 'forgiving' : (strict ? 'strict' : 'standard'),
    generated_status: generatedStatus,
    error_count: errors.length,
    warning_count: warnings.length,
    errors,
    warnings
  };
}

module.exports = {
  SECRET_PATTERNS,
  lintVault
};
