'use strict';

const fs = require('fs');
const path = require('path');
const { formatMarkdown } = require('./yaml-io');
const { withWriteLock } = require('./locking');
const { sha256, slugify } = require('./hash');
const {
  today,
  utcNowIso,
  atomicWriteText,
  loadPolicy,
  loadEntities,
  resolveEntityId,
  scanRecords,
  makeRecordId,
  getAgent,
  defaultOwnerActor
} = require('./model');

const VALID_SIGNAL_KINDS = new Set([
  'gap', 'contradiction', 'friction', 'stale', 'observation', 'broken_reference', 'uncurated_claim'
]);
const VALID_SEVERITIES = new Set(['low', 'medium', 'high']);

function captureSignal(root, opts = {}) {
  return withWriteLock(root, () => {
    const policy = loadPolicy(root);
    const actor = opts.emittedBy || defaultOwnerActor(policy);
    const agent = getAgent(policy, actor);
    if (!agent) {
      throw new Error(`Unknown actor ID: ${actor}`);
    }

    const kind = String(opts.kind || 'observation').toLowerCase();
    if (!VALID_SIGNAL_KINDS.has(kind)) {
      throw new Error(`Invalid signal kind "${kind}". Allowed: ${Array.from(VALID_SIGNAL_KINDS).join(', ')}`);
    }
    const severity = String(opts.severity || 'medium').toLowerCase();
    if (!VALID_SEVERITIES.has(severity)) {
      throw new Error(`Invalid severity "${severity}". Allowed: low, medium, high`);
    }
    const summary = String(opts.summary || '').trim();
    if (!summary) {
      throw new Error('Signal summary is required.');
    }

    const idempotencyKey = opts.idempotencyKey ? String(opts.idempotencyKey).trim() : null;
    if (idempotencyKey) {
      const existing = scanRecords(root, 'factory/signals', 'signal').find(
        (r) => r.meta.idempotency_key === idempotencyKey && (r.meta.status === 'open' || r.meta.status === 'proposed')
      );
      if (existing) {
        return {
          created: false,
          deduplicated: true,
          id: existing.meta.id,
          path: existing.path,
          meta: existing.meta
        };
      }
    }

    const entitiesList = loadEntities(root);
    const entities = (Array.isArray(opts.entities) ? opts.entities : (opts.entities ? String(opts.entities).split(',') : []))
      .map((e) => e.trim())
      .filter(Boolean)
      .map((e) => resolveEntityId(entitiesList, e) || slugify(e));

    const nowIso = utcNowIso();
    const dateDir = nowIso.slice(0, 10);
    const id = makeRecordId('sig', summary.slice(0, 28), nowIso);
    const rel = `factory/signals/${dateDir}/${id}.md`;

    const meta = {
      type: 'signal',
      id,
      kind,
      severity,
      status: 'open',
      emitted_by: actor,
      summary,
      target_namespace: opts.targetNamespace || 'facts',
      entities,
      related_paths: Array.isArray(opts.relatedPaths) ? opts.relatedPaths : [],
      evidence: Array.isArray(opts.evidence) ? opts.evidence : [],
      idempotency_key: idempotencyKey,
      created_at: nowIso,
      proposal_id: null,
      resolved_at: null,
      resolved_by_receipt: null,
      resolution_note: null
    };

    const body = opts.body ? String(opts.body).trim() : summary;
    const content = formatMarkdown(meta, body);
    atomicWriteText(path.join(root, rel), content);

    return {
      created: true,
      deduplicated: false,
      id,
      path: rel,
      digest: sha256(content),
      meta
    };
  });
}

function captureEvent(root, opts = {}) {
  return withWriteLock(root, () => {
    const policy = loadPolicy(root);
    const actor = opts.recordedBy || defaultOwnerActor(policy);
    if (!getAgent(policy, actor)) {
      throw new Error(`Unknown actor ID: ${actor}`);
    }

    const summary = String(opts.summary || '').trim();
    if (!summary) {
      throw new Error('Event summary is required.');
    }

    const entitiesList = loadEntities(root);
    const entities = (Array.isArray(opts.entities) ? opts.entities : (opts.entities ? String(opts.entities).split(',') : []))
      .map((e) => e.trim())
      .filter(Boolean)
      .map((e) => resolveEntityId(entitiesList, e) || slugify(e));

    const occurredAt = opts.occurredAt || utcNowIso();
    const dateDir = occurredAt.slice(0, 10);
    const id = makeRecordId('evt', summary.slice(0, 24), occurredAt);
    const rel = `knowledge/events/${dateDir}/${id}.md`;

    const meta = {
      type: 'event',
      id,
      occurred_at: occurredAt,
      recorded_by: actor,
      summary,
      entities,
      sources: Array.isArray(opts.sources) ? opts.sources : [],
      tags: Array.isArray(opts.tags) ? opts.tags : ['event'],
      sensitivity: opts.sensitivity || 'internal',
      asserts: Array.isArray(opts.asserts) ? opts.asserts : []
    };

    const body = opts.body ? String(opts.body).trim() : summary;
    const content = formatMarkdown(meta, body);
    atomicWriteText(path.join(root, rel), content);

    return {
      created: true,
      id,
      path: rel,
      digest: sha256(content),
      meta
    };
  });
}

function dismissSignal(root, signalId, opts = {}) {
  return withWriteLock(root, () => {
    const signals = scanRecords(root, 'factory/signals', 'signal');
    const target = signals.find((r) => r.meta.id === signalId);
    if (!target) throw new Error(`Signal not found: ${signalId}`);
    if (target.meta.status === 'resolved' || target.meta.status === 'dismissed') {
      throw new Error(`Signal ${signalId} is already ${target.meta.status}.`);
    }

    const policy = loadPolicy(root);
    const actor = opts.actor || defaultOwnerActor(policy);
    const nowIso = utcNowIso();
    const beforeHash = sha256(target.raw);
    const updatedMeta = {
      ...target.meta,
      status: 'dismissed',
      resolved_at: nowIso,
      resolution_note: opts.reason || 'Dismissed during triage.'
    };
    const nextContent = formatMarkdown(updatedMeta, target.body);
    atomicWriteText(target.fullPath, nextContent);

    const rcptId = makeRecordId('rcpt-triage', signalId.slice(0, 16), nowIso);
    const rcptRel = `factory/receipts/${rcptId}.md`;
    const rcptMeta = {
      type: 'receipt',
      id: rcptId,
      mode: 'signal_triage',
      status: 'committed',
      actor_id: actor,
      created_at: nowIso,
      committed_at: nowIso,
      resolved_signals: [signalId],
      touched_files: [
        { path: target.path, action: 'update', before_hash: beforeHash, after_hash: sha256(nextContent) }
      ]
    };
    atomicWriteText(path.join(root, rcptRel), formatMarkdown(rcptMeta, `Dismissed signal \`${signalId}\`: ${updatedMeta.resolution_note}`));

    return { signal: updatedMeta, path: target.path, receipt_id: rcptId, receipt_path: rcptRel, updated_at: today() };
  });
}

module.exports = {
  VALID_SIGNAL_KINDS,
  VALID_SEVERITIES,
  captureSignal,
  captureEvent,
  dismissSignal
};
