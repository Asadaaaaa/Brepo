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
  loadManifest,
  loadPolicy,
  loadPredicates,
  loadEntities,
  saveEntity,
  resolveEntityId,
  defaultOwnerActor,
  hasRole,
  gitHeadSha,
  makeRecordId,
  nextHistoryPath,
  fileHashOrNull
} = require('./model');

function assertOwnerDirectAccess(policy, actor) {
  if (!hasRole(policy, actor, 'owner')) {
    throw new Error(
      `Actor "${actor}" lacks the "owner" role required for direct Personal Mode writes. Use capture signal or propose -> review -> publish.`
    );
  }
}

function writeReceipt(root, { actor, mode, summary, touchedFiles, ops, idempotencyKey = null }) {
  const nowIso = utcNowIso();
  const id = makeRecordId('rcpt', mode, nowIso);
  const rel = `factory/receipts/${id}.md`;
  const meta = {
    type: 'receipt',
    id,
    mode,
    status: 'committed',
    idempotency_key: idempotencyKey,
    actor_id: actor,
    proposer_id: actor,
    proposal_id: null,
    review_ids: [],
    resolved_signals: [],
    created_at: nowIso,
    committed_at: nowIso,
    parent_revision: gitHeadSha(root),
    ops: ops || [],
    touched_files: touchedFiles
  };
  atomicWriteText(path.join(root, rel), formatMarkdown(meta, summary));
  return { id, path: rel, meta };
}

function rememberFact(root, opts = {}) {
  return withWriteLock(root, () => {
    const manifest = loadManifest(root);
    const policy = loadPolicy(root);
    const actor = opts.actor || defaultOwnerActor(policy);
    assertOwnerDirectAccess(policy, actor);

    const trust = String(opts.trust || 'owner').toLowerCase();
    // Hard prompt-injection guardrail
    if (trust === 'external') {
      throw new Error(
        'Blocked: trust "external" cannot be written directly via remember. Save raw evidence under sources/, run capture signal, and use propose -> review -> publish.'
      );
    }
    if (trust !== 'owner' && trust !== 'agent') {
      throw new Error(`Invalid trust level "${trust}". Allowed for remember: owner, agent.`);
    }

    const rawEntity = String(opts.entity || '').trim();
    const rawPred = String(opts.predicate || '').trim();
    const value = opts.value;
    if (!rawEntity || !rawPred || value === undefined || value === null || String(value).trim() === '') {
      throw new Error('remember requires --entity, --predicate, and --value.');
    }

    const predSlug = slugify(rawPred);
    const predicates = (loadPredicates(root).predicates || []).map((p) => (typeof p === 'string' ? p : p.id));
    if (!manifest.settings?.allow_custom_predicates && predicates.length && !predicates.includes(predSlug)) {
      throw new Error(`Predicate "${predSlug}" is not in factory/schema/predicates.yaml.`);
    }

    const touched = [];
    const entities = loadEntities(root);
    let entityId = resolveEntityId(entities, rawEntity);
    if (!entityId) {
      entityId = slugify(rawEntity);
      const entRel = `knowledge/entities/${entityId}.md`;
      const entFull = path.join(root, entRel);
      const beforeEnt = fileHashOrNull(entFull);
      saveEntity(root, {
        id: entityId,
        kind: opts.entityKind || 'concept',
        display_name: opts.entityDisplay || rawEntity,
        summary: opts.entitySummary || `Auto-created entity for ${opts.entityDisplay || rawEntity}.`,
        aliases: [],
        status: 'active',
        pinned: Boolean(opts.pinned)
      });
      touched.push({
        path: entRel,
        action: beforeEnt ? 'update' : 'create',
        before_hash: beforeEnt,
        after_hash: fileHashOrNull(entFull)
      });
    }

    const nowIso = utcNowIso();
    const validFrom = opts.validFrom ? String(opts.validFrom).slice(0, 10) : today();
    const headRel = `knowledge/facts/${entityId}/${predSlug}.md`;
    const headFull = path.join(root, headRel);
    let supersedesRel = null;

    if (fs.existsSync(headFull)) {
      const oldRaw = fs.readFileSync(headFull, 'utf8');
      const { meta: oldMeta, body: oldBody } = splitFrontmatter(oldRaw);
      const oldBefore = sha256(oldRaw);
      const histDate = oldMeta.valid_from || validFrom;
      const histRel = nextHistoryPath(root, `knowledge/facts/${entityId}/${predSlug}`, histDate);
      const histFull = path.join(root, histRel);
      const archivedMeta = {
        ...oldMeta,
        status: 'superseded',
        valid_until: validFrom,
        pinned: false
      };
      const archivedContent = formatMarkdown(archivedMeta, oldBody);
      atomicWriteText(histFull, archivedContent);
      touched.push({
        path: histRel,
        action: 'create',
        before_hash: null,
        after_hash: sha256(archivedContent)
      });
      supersedesRel = histRel;
      touched.push({
        path: headRel,
        action: 'supersede',
        before_hash: oldBefore,
        after_hash: null
      });
    }

    const factId = `fact-${entityId}-${predSlug}-${validFrom.replace(/-/g, '')}`;
    const meta = {
      type: 'fact',
      id: factId,
      entity: entityId,
      predicate: predSlug,
      value: String(value),
      status: 'active',
      trust,
      confidence: opts.confidence !== undefined && opts.confidence !== null ? Number(opts.confidence) : (trust === 'owner' ? 1 : 0.8),
      valid_from: validFrom,
      valid_until: null,
      observed_at: nowIso,
      last_confirmed: validFrom,
      review_after: opts.reviewAfter || null,
      supersedes: supersedesRel,
      pinned: Boolean(opts.pinned),
      sensitivity: opts.sensitivity || 'internal',
      derived_from: Array.isArray(opts.derivedFrom) ? opts.derivedFrom : [],
      summary: opts.summary || `${entityId}.${predSlug} = ${String(value)}`
    };

    const body = opts.body ? String(opts.body).trim() : meta.summary;
    const newContent = formatMarkdown(meta, body);
    atomicWriteText(headFull, newContent);

    const existingHeadEntry = touched.find((t) => t.path === headRel);
    if (existingHeadEntry) {
      existingHeadEntry.after_hash = sha256(newContent);
    } else {
      touched.push({
        path: headRel,
        action: 'create',
        before_hash: null,
        after_hash: sha256(newContent)
      });
    }

    const receipt = writeReceipt(root, {
      actor,
      mode: 'direct_transaction',
      summary: `Remembered fact \`${entityId}.${predSlug}\` = \`${String(value)}\`.`,
      touchedFiles: touched,
      ops: [{ op: 'upsert_fact', entity: entityId, predicate: predSlug, value: String(value), trust }]
    });

    return {
      id: factId,
      path: headRel,
      superseded: supersedesRel,
      receipt_id: receipt.id,
      receipt_path: receipt.path,
      meta
    };
  });
}

function forgetFact(root, opts = {}) {
  return withWriteLock(root, () => {
    const policy = loadPolicy(root);
    const actor = opts.actor || defaultOwnerActor(policy);
    assertOwnerDirectAccess(policy, actor);

    const entities = loadEntities(root);
    const entityId = resolveEntityId(entities, opts.entity) || slugify(opts.entity || '');
    const predSlug = slugify(opts.predicate || '');
    if (!entityId || !predSlug) {
      throw new Error('forget requires --entity and --predicate.');
    }

    const headRel = `knowledge/facts/${entityId}/${predSlug}.md`;
    const headFull = path.join(root, headRel);
    if (!fs.existsSync(headFull)) {
      throw new Error(`Active fact not found: ${headRel}`);
    }

    const oldRaw = fs.readFileSync(headFull, 'utf8');
    const beforeHash = sha256(oldRaw);
    const { meta: oldMeta, body: oldBody } = splitFrontmatter(oldRaw);
    const retractDate = opts.date || today();
    const reason = opts.reason || 'Retracted by owner.';

    const histRel = nextHistoryPath(root, `knowledge/facts/${entityId}/${predSlug}`, oldMeta.valid_from || retractDate);
    const histFull = path.join(root, histRel);
    const archivedMeta = {
      ...oldMeta,
      status: 'retracted',
      valid_until: retractDate,
      retracted_reason: reason,
      pinned: false
    };
    const archivedContent = formatMarkdown(archivedMeta, `${oldBody}\n\n> Retracted on ${retractDate}: ${reason}`.trim());
    atomicWriteText(histFull, archivedContent);
    fs.unlinkSync(headFull);

    const touched = [
      { path: histRel, action: 'create', before_hash: null, after_hash: sha256(archivedContent) },
      { path: headRel, action: 'retract', before_hash: beforeHash, after_hash: null }
    ];

    const receipt = writeReceipt(root, {
      actor,
      mode: 'direct_transaction',
      summary: `Non-destructively retracted fact \`${entityId}.${predSlug}\`: ${reason}`,
      touchedFiles: touched,
      ops: [{ op: 'retract_fact', entity: entityId, predicate: predSlug, reason }]
    });

    return {
      retracted: true,
      archived_path: histRel,
      removed_head: headRel,
      receipt_id: receipt.id,
      receipt_path: receipt.path,
      reason
    };
  });
}

function writeNote(root, opts = {}) {
  return withWriteLock(root, () => {
    const policy = loadPolicy(root);
    const actor = opts.actor || defaultOwnerActor(policy);
    assertOwnerDirectAccess(policy, actor);

    const title = String(opts.title || '').trim();
    const slug = slugify(opts.slug || title);
    const kind = slugify(opts.kind || 'memories');
    if (!title) throw new Error('note requires --title.');

    const rel = `knowledge/notes/${kind}/${slug}.md`;
    const full = path.join(root, rel);
    const beforeHash = fileHashOrNull(full);

    const entitiesList = loadEntities(root);
    const entities = (Array.isArray(opts.entities) ? opts.entities : (opts.entities ? String(opts.entities).split(',') : []))
      .map((e) => e.trim())
      .filter(Boolean)
      .map((e) => resolveEntityId(entitiesList, e) || slugify(e));
    const tags = Array.isArray(opts.tags) ? opts.tags : (opts.tags ? String(opts.tags).split(',').map((t) => t.trim()).filter(Boolean) : [kind]);
    const links = Array.isArray(opts.links) ? opts.links : [];

    const meta = {
      type: 'note',
      id: `note-${kind}-${slug}`,
      kind: kind === 'memories' ? 'memory' : (kind === 'projects' ? 'project' : kind),
      title,
      authoritative: false,
      entities,
      tags,
      links,
      sensitivity: opts.sensitivity || 'internal',
      summary: opts.summary || title,
      updated: today()
    };

    const body = String(opts.body || `# ${title}\n`).trim();
    const content = formatMarkdown(meta, body);
    atomicWriteText(full, content);

    const receipt = writeReceipt(root, {
      actor,
      mode: 'direct_transaction',
      summary: `${beforeHash ? 'Updated' : 'Created'} non-authoritative note \`${rel}\`.`,
      touchedFiles: [
        { path: rel, action: beforeHash ? 'update' : 'create', before_hash: beforeHash, after_hash: sha256(content) }
      ],
      ops: [{ op: 'upsert_note', path: rel, title }]
    });

    return {
      id: meta.id,
      path: rel,
      receipt_id: receipt.id,
      receipt_path: receipt.path,
      meta
    };
  });
}

module.exports = {
  rememberFact,
  forgetFact,
  writeNote
};
