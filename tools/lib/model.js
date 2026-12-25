'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { splitFrontmatter, formatMarkdown, parseYaml } = require('./yaml-io');
const { sha256, shortHash, normalizeText, slugify } = require('./hash');

const SPEC_VERSION = '2.0';
const PROTOCOL = 'brepo-knowledge-factory';

const PLANES = {
  sources: 'sources',
  knowledge: 'knowledge',
  factory: 'factory',
  generated: '_generated',
  agents: 'agents'
};

const KNOWLEDGE_DIRS = {
  entities: 'knowledge/entities',
  projects: 'knowledge/projects',
  facts: 'knowledge/facts',
  events: 'knowledge/events',
  skills: 'knowledge/skills',
  guidance: 'knowledge/guidance',
  decisions: 'knowledge/decisions',
  notes: 'knowledge/notes'
};

const FACTORY_DIRS = {
  schema: 'factory/schema',
  signals: 'factory/signals',
  proposals: 'factory/proposals',
  reviews: 'factory/reviews',
  receipts: 'factory/receipts',
  archives: 'factory/archives',
  activity: 'factory/activity',
  discovery: 'factory/discovery',
  staging: 'factory/_staging'
};

const ALLOWED_EXTS = new Set(['.md', '.json', '.html']);

function toPosix(p) {
  return String(p).split(path.sep).join('/').replace(/\\/g, '/');
}

function relPath(root, fullPath) {
  return toPosix(path.relative(root, fullPath));
}

function today() {
  const override = process.env.BREPO_TODAY || process.env.KF_TODAY;
  if (override && /^\d{4}-\d{2}-\d{2}$/.test(override)) return override;
  return new Date().toISOString().slice(0, 10);
}

function utcNowIso() {
  const override = process.env.BREPO_TODAY || process.env.KF_TODAY;
  if (override && /^\d{4}-\d{2}-\d{2}$/.test(override)) {
    return `${override}T00:00:00Z`;
  }
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function compactTimestamp(iso) {
  return String(iso || utcNowIso())
    .replace(/[-:]/g, '')
    .replace(/\.\d+/, '')
    .toLowerCase();
}

function atomicWriteText(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(targetPath)}.tmp.${process.pid}.${Date.now()}`);
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

function readYamlFile(filePath, fallback = {}) {
  if (!fs.existsSync(filePath)) return fallback;
  const raw = fs.readFileSync(filePath, 'utf8');
  return parseYaml(raw) || fallback;
}

function walkFiles(dir, options = {}, results = []) {
  if (!fs.existsSync(dir)) return results;
  const exts = options.exts === null ? null : (options.exts || ALLOWED_EXTS);
  const skipHidden = options.skipHidden !== false;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (skipHidden && entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(fullPath, options, results);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!exts || exts.has(ext)) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

function ensureVaultDirs(root) {
  const dirs = [
    'sources',
    'sources/okf-imports',
    'knowledge',
    'knowledge/entities',
    'knowledge/projects',
    'knowledge/facts',
    'knowledge/events',
    'knowledge/skills',
    'knowledge/guidance',
    'knowledge/decisions',
    'knowledge/notes',
    'knowledge/notes/profile',
    'knowledge/notes/memories',
    'factory',
    'factory/schema',
    'factory/signals',
    'factory/proposals',
    'factory/reviews',
    'factory/receipts',
    'factory/archives',
    'factory/activity',
    'factory/discovery',
    'factory/_staging',
    '_generated',
    '_generated/views',
    '_generated/views/by-entity',
    '_generated/indexes',
    'agents',
    'logs',
    'assets'
  ];
  for (const d of dirs) {
    fs.mkdirSync(path.join(root, d), { recursive: true });
  }
}

function loadPrivacyPolicy(root) {
  return readYamlFile(path.join(root, 'factory', 'schema', 'privacy.yaml'), {
    defaults_by_ownership: {
      office: { privacy_mode: 'minimal', commercial: 'omit', docs_location: 'knowledge' },
      client: { privacy_mode: 'standard', commercial: 'tracked', docs_location: 'knowledge' },
      personal: { privacy_mode: 'full', commercial: 'tracked', docs_location: 'knowledge' },
      team: { privacy_mode: 'standard', commercial: 'tracked', docs_location: 'knowledge' },
      academic: { privacy_mode: 'full', commercial: 'omit', docs_location: 'knowledge' }
    },
    overrides: {},
    bootstrap_excludes: ['commercial', 'contact']
  });
}

function effectiveProjectPrivacy(privacy, meta) {
  const ownership = String((meta && meta.ownership) || 'personal').toLowerCase();
  const slug = String((meta && meta.slug) || '').toLowerCase();
  const base = (privacy && privacy.defaults_by_ownership && privacy.defaults_by_ownership[ownership]) || {
    privacy_mode: 'standard',
    commercial: 'tracked',
    docs_location: 'knowledge'
  };
  const override = (privacy && privacy.overrides && privacy.overrides[slug]) || {};
  return {
    privacy_mode: override.privacy_mode || (meta && meta.privacy_mode) || base.privacy_mode || 'standard',
    commercial: override.commercial || base.commercial || 'tracked',
    docs_location: override.docs_location || base.docs_location || 'knowledge'
  };
}

function loadManifest(root) {
  return readYamlFile(path.join(root, 'factory', 'schema', 'manifest.yaml'), {
    spec_version: SPEC_VERSION,
    protocol: PROTOCOL,
    vault_name: 'Brepo Knowledge Factory',
    profile: 'personal',
    settings: {
      stale_after_days: 180,
      require_generated_clean: true,
      allow_custom_predicates: true,
      max_source_preview_bytes: 4096,
      self_approval_allowed: false
    }
  });
}

function loadPolicy(root) {
  return readYamlFile(path.join(root, 'factory', 'schema', 'policy.yaml'), {
    roles: {
      executor: { can_capture: true, direct_transact: false, max_trust: 'agent' },
      curator: { can_capture: true, direct_transact: false, max_trust: 'agent' },
      reviewer: { can_capture: true, direct_transact: false, max_trust: 'owner' },
      owner: { can_capture: true, direct_transact: true, max_trust: 'owner' }
    },
    namespaces: [],
    agents: [
      { id: 'agent-owner-00000001', display_name: 'Vault Owner', roles: ['owner', 'reviewer'] },
      { id: 'agent-reviewer-00000002', display_name: 'Governance Reviewer', roles: ['reviewer'] },
      { id: 'agent-curator-00000003', display_name: 'Knowledge Curator', roles: ['curator'] },
      { id: 'agent-executor-00000004', display_name: 'Task Executor', roles: ['executor'] }
    ]
  });
}

function loadBootstrapConfig(root) {
  return readYamlFile(path.join(root, 'factory', 'schema', 'bootstrap.yaml'), {
    default_profile: 'personal',
    lookback_days: 45,
    profiles: {
      personal: {
        budget_chars: 4800,
        sections: ['critical_guidance', 'pinned_facts', { active_skills: 8 }, { recent_decisions: 5 }, { active_entities: 8 }, { recent_events: 6 }]
      },
      default: {
        budget_chars: 6000,
        sections: ['critical_guidance', 'pinned_facts', { active_skills: 8 }, { recent_decisions: 5 }, { active_entities: 6 }, { recent_events: 8 }]
      },
      executor: {
        budget_chars: 5000,
        sections: ['critical_guidance', 'pinned_facts', { active_skills: 10 }, { recent_decisions: 5 }, { active_entities: 5 }]
      },
      curator: {
        budget_chars: 6000,
        sections: [{ open_signals: 12 }, { pending_proposals: 8 }, { stale_knowledge: 8 }, { recent_events: 10 }, 'critical_guidance']
      }
    }
  });
}

function loadPredicates(root) {
  return readYamlFile(path.join(root, 'factory', 'schema', 'predicates.yaml'), { predicates: [] });
}

function loadSchemas(root) {
  const schemaDir = path.join(root, 'factory', 'schema');
  const map = {};
  if (!fs.existsSync(schemaDir)) return map;
  for (const name of fs.readdirSync(schemaDir)) {
    if (name.endsWith('.schema.yaml')) {
      const typeName = name.replace(/\.schema\.yaml$/, '');
      map[typeName] = readYamlFile(path.join(schemaDir, name), {});
    }
  }
  return map;
}

function getAgent(policy, actorId) {
  const agents = Array.isArray(policy.agents) ? policy.agents : [];
  return agents.find((a) => a.id === actorId) || null;
}

function hasRole(policy, actorId, roleName) {
  const agent = getAgent(policy, actorId);
  return Boolean(agent && Array.isArray(agent.roles) && agent.roles.includes(roleName));
}

function defaultOwnerActor(policy) {
  const agents = Array.isArray(policy.agents) ? policy.agents : [];
  const owner = agents.find((a) => Array.isArray(a.roles) && a.roles.includes('owner'));
  return owner ? owner.id : 'agent-owner-00000001';
}

function getNamespacePolicy(policy, namespace) {
  const list = Array.isArray(policy.namespaces) ? policy.namespaces : [];
  return list.find((n) => n.id === namespace) || list.find((n) => n.id === 'mixed') || {
    id: namespace,
    required_approvals: 1,
    allowed_proposers: ['curator', 'owner'],
    allowed_reviewers: ['reviewer', 'owner'],
    external_requires_review: true
  };
}

function normalizeEntityRecord(e) {
  const id = String(e.id || slugify(e.display_name || e.name || 'entity'));
  const aliases = Array.isArray(e.aliases) ? e.aliases.map(String) : [];
  const normalizedAliases = Array.from(new Set([id, e.display_name || '', ...aliases].filter(Boolean).map(normalizeText)));
  return {
    id,
    kind: e.kind || 'concept',
    display_name: e.display_name || id,
    summary: e.summary || '',
    aliases,
    normalizedAliases,
    status: e.status || 'active',
    pinned: Boolean(e.pinned)
  };
}

function loadEntities(root) {
  const map = new Map();

  // 1. Legacy fallback: single knowledge/entities.md
  const legacyPath = path.join(root, 'knowledge', 'entities.md');
  if (fs.existsSync(legacyPath)) {
    const raw = fs.readFileSync(legacyPath, 'utf8');
    const { meta } = splitFrontmatter(raw);
    for (const e of Array.isArray(meta.entities) ? meta.entities : []) {
      const rec = normalizeEntityRecord(e);
      map.set(rec.id, rec);
    }
  }

  // 2. Canonical per-file entities: knowledge/entities/<id>.md (multi-device conflict-free)
  const dir = path.join(root, 'knowledge', 'entities');
  if (fs.existsSync(dir)) {
    for (const f of walkFiles(dir, { exts: new Set(['.md']) })) {
      const raw = fs.readFileSync(f, 'utf8');
      const { meta } = splitFrontmatter(raw);
      const id = meta.id || path.basename(f, '.md');
      const rec = normalizeEntityRecord({ ...meta, id });
      map.set(rec.id, rec);
    }
  }

  return Array.from(map.values()).sort((a, b) => a.id.localeCompare(b.id));
}

function saveEntity(root, entity) {
  const rec = normalizeEntityRecord(entity);
  const rel = `knowledge/entities/${rec.id}.md`;
  const filePath = path.join(root, rel);
  const meta = {
    type: 'entity',
    id: rec.id,
    kind: rec.kind,
    display_name: rec.display_name,
    summary: rec.summary,
    aliases: rec.aliases,
    status: rec.status,
    pinned: rec.pinned,
    updated: today()
  };
  atomicWriteText(filePath, formatMarkdown(meta, rec.summary || `Canonical entity for ${rec.display_name}.`));
  return rel;
}

function saveEntities(root, entities) {
  const saved = [];
  for (const e of Array.isArray(entities) ? entities : []) {
    saved.push(saveEntity(root, e));
  }
  return saved;
}

function resolveEntityId(entities, input) {
  const norm = normalizeText(input);
  if (!norm) return null;
  for (const e of entities) {
    if (normalizeText(e.id) === norm || e.normalizedAliases.includes(norm)) {
      return e.id;
    }
  }
  return null;
}

function scanRecords(root, relDir, expectedType = null) {
  const fullDir = path.join(root, relDir);
  if (!fs.existsSync(fullDir)) return [];
  const files = walkFiles(fullDir, { exts: new Set(['.md']) });
  const records = [];
  for (const f of files) {
    const raw = fs.readFileSync(f, 'utf8');
    const { meta, body, hasFrontmatter } = splitFrontmatter(raw);
    const rp = relPath(root, f);
    if (expectedType && meta.type && meta.type !== expectedType) continue;
    records.push({
      path: rp,
      fullPath: f,
      meta,
      body: body.trim(),
      raw,
      hasFrontmatter,
      digest: sha256(raw)
    });
  }
  return records;
}

function isHistoryPath(relP) {
  const parts = String(relP).split('/');
  // knowledge/facts/{entity}/{pred}/{YYYY-MM-DD}.md => 5 parts
  if (relP.startsWith('knowledge/facts/') && parts.length >= 5) return true;
  // knowledge/skills/{slug}/{YYYY-MM-DD}.md => 4 parts
  if (relP.startsWith('knowledge/skills/') && parts.length >= 4) return true;
  if (relP.startsWith('knowledge/guidance/') && parts.length >= 4) return true;
  if (relP.startsWith('knowledge/decisions/') && parts.length >= 4) return true;
  return false;
}

function isActiveHead(record) {
  const status = String(record.meta?.status || 'active').toLowerCase();
  if (isHistoryPath(record.path)) return false;
  return status === 'active' || status === 'accepted';
}

function isVisibleAsOf(record, asOfDate) {
  const asOf = asOfDate || today();
  const meta = record.meta || {};
  const status = String(meta.status || 'active').toLowerCase();
  if (status === 'retracted') {
    const until = meta.valid_until ? String(meta.valid_until).slice(0, 10) : null;
    if (!until || asOf >= until) return false;
  }
  const validFrom = meta.valid_from ? String(meta.valid_from).slice(0, 10) : null;
  const validUntil = meta.valid_until ? String(meta.valid_until).slice(0, 10) : null;
  if (validFrom && asOf < validFrom) return false;
  if (validUntil && asOf >= validUntil) return false;
  if (!validFrom && !validUntil) {
    return isActiveHead(record);
  }
  return true;
}

function extractWikilinks(text) {
  const links = [];
  const regex = /\[\[([^\]]+)\]\]/g;
  let m;
  while ((m = regex.exec(String(text || ''))) !== null) {
    const target = m[1].split('|')[0].trim();
    if (target) links.push(target);
  }
  return links;
}

function extractTitleFromHtml(raw, fallback) {
  const m = String(raw || '').match(/<title>([^<]+)<\/title>/i);
  return m ? m[1].trim() : fallback;
}

function extractTitleFromMd(body, fallback) {
  const m = String(body || '').match(/^#\s+(.+)$/m);
  return m ? m[1].trim() : fallback;
}

function gitHeadSha(root) {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000
    }).trim();
  } catch (_) {
    return null;
  }
}

function makeRecordId(prefix, slugText, iso) {
  const ts = compactTimestamp(iso);
  const slug = slugify(slugText).slice(0, 24).replace(/-+$/, '') || 'rec';
  const suffix = shortHash(`${prefix}:${slug}:${ts}:${Math.random()}:${process.hrtime.bigint()}`, 8);
  return `${prefix}-${slug}-${ts}-${suffix}`;
}

function nextHistoryPath(root, baseRelNoExt, dateStr) {
  const cleanDate = (dateStr || today()).slice(0, 10);
  let candidate = `${baseRelNoExt}/${cleanDate}.md`;
  let counter = 2;
  while (fs.existsSync(path.join(root, candidate))) {
    candidate = `${baseRelNoExt}/${cleanDate}-${counter}.md`;
    counter++;
  }
  return candidate;
}

function addDays(dateStr, days) {
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return today();
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
}

function daysBetween(olderDate, newerDate) {
  const a = new Date(`${String(olderDate).slice(0, 10)}T00:00:00Z`);
  const b = new Date(`${String(newerDate).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  return Math.floor((b - a) / 86400000);
}

function fileHashOrNull(fullPath) {
  if (!fs.existsSync(fullPath)) return null;
  return sha256(fs.readFileSync(fullPath));
}

function safeResolveInside(root, relTarget) {
  const clean = toPosix(String(relTarget || '')).replace(/^\/+/, '');
  const resolved = path.resolve(root, clean);
  const rootResolved = path.resolve(root);
  if (resolved !== rootResolved && !resolved.startsWith(rootResolved + path.sep)) {
    throw new Error(`Path escapes vault root: ${relTarget}`);
  }
  return resolved;
}

function getPlane(rp) {
  const p = toPosix(rp);
  if (p.startsWith('sources/')) return 'sources';
  if (p.startsWith('knowledge/')) return 'knowledge';
  if (p.startsWith('factory/')) return 'factory';
  if (p.startsWith('_generated/')) return '_generated';
  if (p.startsWith('agents/')) return 'agents';
  return 'other';
}

module.exports = {
  SPEC_VERSION,
  PROTOCOL,
  PLANES,
  KNOWLEDGE_DIRS,
  FACTORY_DIRS,
  ALLOWED_EXTS,
  toPosix,
  relPath,
  today,
  utcNowIso,
  compactTimestamp,
  atomicWriteText,
  readYamlFile,
  walkFiles,
  ensureVaultDirs,
  loadManifest,
  loadPolicy,
  loadPrivacyPolicy,
  effectiveProjectPrivacy,
  loadBootstrapConfig,
  loadPredicates,
  loadSchemas,
  getAgent,
  hasRole,
  defaultOwnerActor,
  getNamespacePolicy,
  loadEntities,
  saveEntity,
  saveEntities,
  resolveEntityId,
  scanRecords,
  isHistoryPath,
  isActiveHead,
  isVisibleAsOf,
  extractWikilinks,
  extractTitleFromHtml,
  extractTitleFromMd,
  gitHeadSha,
  makeRecordId,
  nextHistoryPath,
  addDays,
  daysBetween,
  fileHashOrNull,
  safeResolveInside,
  getPlane
};
