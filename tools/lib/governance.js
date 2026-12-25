'use strict';

const fs = require('fs');
const path = require('path');
const { splitFrontmatter, formatMarkdown } = require('./yaml-io');
const { withWriteLock } = require('./locking');
const { sha256, computeProposalHash, slugify } = require('./hash');
const {
  today,
  utcNowIso,
  atomicWriteText,
  loadManifest,
  loadPolicy,
  loadEntities,
  saveEntity,
  resolveEntityId,
  scanRecords,
  hasRole,
  getAgent,
  getNamespacePolicy,
  gitHeadSha,
  makeRecordId,
  nextHistoryPath,
  fileHashOrNull
} = require('./model');

const SUPPORTED_OPS = new Set([
  'upsert_fact',
  'retract_fact',
  'upsert_skill',
  'upsert_guidance',
  'upsert_decision',
  'upsert_entity',
  'upsert_note'
]);

function validateOps(ops) {
  if (!Array.isArray(ops) || ops.length === 0) {
    throw new Error('Proposal ops must be a non-empty array (diagnostic findings belong in factory/signals/).');
  }
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!op || typeof op !== 'object' || !SUPPORTED_OPS.has(op.op)) {
      throw new Error(`Unsupported operation at ops[${i}]: ${op && op.op}. Allowed: ${Array.from(SUPPORTED_OPS).join(', ')}`);
    }
    if (op.op === 'upsert_fact') {
      if (!op.entity || !op.predicate || op.value === undefined || op.value === null) {
        throw new Error(`ops[${i}] (upsert_fact) requires entity, predicate, and value.`);
      }
    } else if (op.op === 'retract_fact') {
      if (!op.entity || !op.predicate) {
        throw new Error(`ops[${i}] (retract_fact) requires entity and predicate.`);
      }
    } else if (op.op === 'upsert_skill') {
      if (!op.slug || !op.title) {
        throw new Error(`ops[${i}] (upsert_skill) requires slug and title.`);
      }
    } else if (op.op === 'upsert_guidance') {
      if (!op.slug || !op.title || !op.policy_rule) {
        throw new Error(`ops[${i}] (upsert_guidance) requires slug, title, and policy_rule.`);
      }
    } else if (op.op === 'upsert_decision') {
      if (!op.id || !op.title || !op.summary) {
        throw new Error(`ops[${i}] (upsert_decision) requires id, title, and summary.`);
      }
    } else if (op.op === 'upsert_entity') {
      if (!op.id || !op.display_name) {
        throw new Error(`ops[${i}] (upsert_entity) requires id and display_name.`);
      }
    } else if (op.op === 'upsert_note') {
      if (!op.slug || !op.title) {
        throw new Error(`ops[${i}] (upsert_note) requires slug and title.`);
      }
    }
  }
}

function findProposal(root, proposalId) {
  const proposals = scanRecords(root, 'factory/proposals', 'proposal');
  return proposals.find((r) => r.meta.id === proposalId) || null;
}

function createProposal(root, opts = {}) {
  return withWriteLock(root, () => {
    const policy = loadPolicy(root);
    const proposer = opts.proposer || 'agent-curator-00000003';
    const agent = getAgent(policy, proposer);
    if (!agent) throw new Error(`Unknown proposer actor ID: ${proposer}`);

    const namespace = String(opts.namespace || 'mixed');
    const nsPolicy = getNamespacePolicy(policy, namespace);
    const allowed = Array.isArray(nsPolicy.allowed_proposers) ? nsPolicy.allowed_proposers : ['curator', 'owner'];
    if (!allowed.some((r) => hasRole(policy, proposer, r))) {
      throw new Error(`Proposer "${proposer}" lacks allowed role (${allowed.join(', ')}) for namespace "${namespace}".`);
    }

    const title = String(opts.title || '').trim();
    if (!title) throw new Error('Proposal title is required.');
    const ops = opts.ops;
    validateOps(ops);

    const resolvesSignals = Array.isArray(opts.resolvesSignals) ? opts.resolvesSignals.filter(Boolean) : [];
    const nowIso = utcNowIso();
    const id = opts.id || makeRecordId('prop', title.slice(0, 24), nowIso);
    const rel = `factory/proposals/${id}.md`;

    const hashInput = {
      title,
      namespace,
      proposer_id: proposer,
      ops,
      resolves_signals: resolvesSignals
    };
    const contentHash = computeProposalHash(hashInput);

    const meta = {
      type: 'proposal',
      id,
      title,
      namespace,
      proposer_id: proposer,
      status: 'proposed',
      created_at: nowIso,
      required_approvals: Number(nsPolicy.required_approvals || 1),
      resolves_signals: resolvesSignals,
      ops,
      content_hash: contentHash,
      review_ids: [],
      published_receipt_id: null
    };

    const body = opts.body ? String(opts.body).trim() : `Proposal **${title}** with ${ops.length} executable operation(s).`;
    atomicWriteText(path.join(root, rel), formatMarkdown(meta, body));

    // Mark linked open signals as proposed
    const signals = scanRecords(root, 'factory/signals', 'signal');
    for (const sid of resolvesSignals) {
      const sig = signals.find((s) => s.meta.id === sid);
      if (sig && sig.meta.status === 'open') {
        const updatedSig = { ...sig.meta, status: 'proposed', proposal_id: id };
        atomicWriteText(sig.fullPath, formatMarkdown(updatedSig, sig.body));
      }
    }

    return { id, path: rel, content_hash: contentHash, meta };
  });
}

function reviewProposal(root, opts = {}) {
  return withWriteLock(root, () => {
    const manifest = loadManifest(root);
    const policy = loadPolicy(root);
    const proposal = findProposal(root, opts.proposalId);
    if (!proposal) throw new Error(`Proposal not found: ${opts.proposalId}`);

    if (proposal.meta.status === 'published') {
      throw new Error(`Proposal ${opts.proposalId} is already published.`);
    }

    const reviewer = opts.reviewer || 'agent-reviewer-00000002';
    const agent = getAgent(policy, reviewer);
    if (!agent) throw new Error(`Unknown reviewer actor ID: ${reviewer}`);

    if (!manifest.settings?.self_approval_allowed && reviewer === proposal.meta.proposer_id) {
      throw new Error(`Self-approval prohibited: reviewer "${reviewer}" cannot review proposal authored by the same actor.`);
    }

    const nsPolicy = getNamespacePolicy(policy, proposal.meta.namespace);
    const allowedReviewers = Array.isArray(nsPolicy.allowed_reviewers) ? nsPolicy.allowed_reviewers : ['reviewer', 'owner'];
    if (!allowedReviewers.some((r) => hasRole(policy, reviewer, r))) {
      throw new Error(`Reviewer "${reviewer}" lacks allowed role (${allowedReviewers.join(', ')}) for namespace "${proposal.meta.namespace}".`);
    }

    const verdict = String(opts.verdict || '').toLowerCase();
    if (!['approved', 'rejected', 'changes_requested'].includes(verdict)) {
      throw new Error(`Invalid verdict "${verdict}". Allowed: approved, rejected, changes_requested.`);
    }
    const comment = String(opts.comment || '').trim();
    if ((verdict === 'rejected' || verdict === 'changes_requested') && !comment) {
      throw new Error(`Review comment is mandatory for verdict "${verdict}".`);
    }

    // Verify proposal integrity hash hasn't drifted since creation
    const expectedHash = computeProposalHash(proposal.meta);
    if (proposal.meta.content_hash !== expectedHash) {
      throw new Error(
        `Proposal hash mismatch for ${opts.proposalId}: recorded ${proposal.meta.content_hash}, computed ${expectedHash}.`
      );
    }

    const nowIso = utcNowIso();
    const revId = makeRecordId('rev', proposal.meta.title.slice(0, 20), nowIso);
    const revRel = `factory/reviews/${revId}.md`;
    const revMeta = {
      type: 'review',
      id: revId,
      proposal_id: proposal.meta.id,
      reviewer_id: reviewer,
      verdict,
      created_at: nowIso,
      proposal_content_hash: expectedHash,
      comment: comment || 'Approved.'
    };
    atomicWriteText(path.join(root, revRel), formatMarkdown(revMeta, revMeta.comment));

    const existingReviews = Array.isArray(proposal.meta.review_ids) ? proposal.meta.review_ids : [];
    const updatedPropMeta = {
      ...proposal.meta,
      status: verdict,
      review_ids: Array.from(new Set([...existingReviews, revId]))
    };
    atomicWriteText(proposal.fullPath, formatMarkdown(updatedPropMeta, proposal.body));

    return {
      review_id: revId,
      review_path: revRel,
      proposal_id: proposal.meta.id,
      proposal_status: verdict,
      proposal_content_hash: expectedHash
    };
  });
}

/**
 * Zero-copy shadow validation: validates derived_from references & op targets
 * against disk metadata without ever copying sources/ into a temp directory.
 */
function shadowValidateOps(root, proposalMeta) {
  const errors = [];
  for (let i = 0; i < proposalMeta.ops.length; i++) {
    const op = proposalMeta.ops[i];
    if (Array.isArray(op.derived_from)) {
      for (const ref of op.derived_from) {
        if (!fs.existsSync(path.join(root, String(ref)))) {
          errors.push(`ops[${i}] references missing derived_from path: ${ref}`);
        }
      }
    }
    if (op.op === 'retract_fact') {
      const entity = slugify(op.entity);
      const pred = slugify(op.predicate);
      if (!fs.existsSync(path.join(root, `knowledge/facts/${entity}/${pred}.md`))) {
        errors.push(`ops[${i}] retract_fact target missing: knowledge/facts/${entity}/${pred}.md`);
      }
    }
  }
  return errors;
}

function applyOpToDisk(root, op, context, touched) {
  const nowIso = context.nowIso;
  const pubDate = nowIso.slice(0, 10);
  const receiptRef = context.receiptRel;

  function archiveExistingHead(headRel, histBaseNoExt, statusOnArchive, validUntil, reason) {
    const headFull = path.join(root, headRel);
    if (!fs.existsSync(headFull)) return null;
    const oldRaw = fs.readFileSync(headFull, 'utf8');
    const { meta: oldMeta, body: oldBody } = splitFrontmatter(oldRaw);
    const histRel = nextHistoryPath(root, histBaseNoExt, oldMeta.valid_from || oldMeta.last_confirmed || pubDate);
    const archivedMeta = {
      ...oldMeta,
      status: statusOnArchive,
      valid_until: validUntil,
      pinned: false
    };
    if (reason) archivedMeta.retracted_reason = reason;
    const archivedContent = formatMarkdown(archivedMeta, oldBody);
    atomicWriteText(path.join(root, histRel), archivedContent);
    touched.push({ path: histRel, action: 'create', before_hash: null, after_hash: sha256(archivedContent) });
    return { histRel, oldBeforeHash: sha256(oldRaw) };
  }

  function withReceiptProvenance(list) {
    const base = Array.isArray(list) ? list.slice() : [];
    if (!base.includes(receiptRef)) base.push(receiptRef);
    return base;
  }

  if (op.op === 'upsert_entity') {
    const id = slugify(op.id);
    const entRel = `knowledge/entities/${id}.md`;
    const entFull = path.join(root, entRel);
    const beforeHash = fileHashOrNull(entFull);
    const existing = loadEntities(root).find((e) => e.id === id) || {};
    saveEntity(root, {
      ...existing,
      id,
      kind: op.kind || existing.kind || 'concept',
      display_name: op.display_name,
      summary: op.summary || existing.summary || '',
      aliases: Array.isArray(op.aliases) ? op.aliases : (existing.aliases || []),
      status: op.status || existing.status || 'active',
      pinned: op.pinned !== undefined ? Boolean(op.pinned) : Boolean(existing.pinned)
    });
    touched.push({
      path: entRel,
      action: beforeHash ? 'update' : 'create',
      before_hash: beforeHash,
      after_hash: fileHashOrNull(entFull)
    });
    return;
  }

  if (op.op === 'upsert_fact') {
    const entities = loadEntities(root);
    const entityId = resolveEntityId(entities, op.entity) || slugify(op.entity);
    const predSlug = slugify(op.predicate);
    const headRel = `knowledge/facts/${entityId}/${predSlug}.md`;
    const archived = archiveExistingHead(headRel, `knowledge/facts/${entityId}/${predSlug}`, 'superseded', pubDate);
    const validFrom = op.valid_from || pubDate;
    const meta = {
      type: 'fact',
      id: op.id || `fact-${entityId}-${predSlug}-${validFrom.replace(/-/g, '')}`,
      entity: entityId,
      predicate: predSlug,
      value: String(op.value),
      status: 'active',
      trust: op.trust || 'agent',
      confidence: op.confidence !== undefined ? Number(op.confidence) : 0.9,
      valid_from: validFrom,
      valid_until: null,
      observed_at: nowIso,
      last_confirmed: pubDate,
      review_after: op.review_after || null,
      supersedes: archived ? archived.histRel : null,
      pinned: Boolean(op.pinned),
      sensitivity: op.sensitivity || 'internal',
      derived_from: withReceiptProvenance(op.derived_from),
      summary: op.summary || `${entityId}.${predSlug} = ${String(op.value)}`
    };
    const content = formatMarkdown(meta, op.body || meta.summary);
    atomicWriteText(path.join(root, headRel), content);
    touched.push({
      path: headRel,
      action: archived ? 'supersede' : 'create',
      before_hash: archived ? archived.oldBeforeHash : null,
      after_hash: sha256(content)
    });
    return;
  }

  if (op.op === 'retract_fact') {
    const entityId = slugify(op.entity);
    const predSlug = slugify(op.predicate);
    const headRel = `knowledge/facts/${entityId}/${predSlug}.md`;
    const archived = archiveExistingHead(headRel, `knowledge/facts/${entityId}/${predSlug}`, 'retracted', pubDate, op.reason || 'Retracted by proposal.');
    if (archived) {
      fs.unlinkSync(path.join(root, headRel));
      touched.push({ path: headRel, action: 'retract', before_hash: archived.oldBeforeHash, after_hash: null });
    }
    return;
  }

  if (op.op === 'upsert_skill') {
    const slug = slugify(op.slug);
    const headRel = `knowledge/skills/${slug}.md`;
    const archived = archiveExistingHead(headRel, `knowledge/skills/${slug}`, 'superseded', pubDate);
    const prevVersion = archived ? Number(splitFrontmatter(fs.readFileSync(path.join(root, archived.histRel), 'utf8')).meta.version || 1) : 0;
    const meta = {
      type: 'skill',
      id: op.id || `skill-${slug}-v${prevVersion + 1}`,
      slug,
      title: op.title,
      status: 'active',
      version: prevVersion + 1,
      origin: op.origin || 'custom',
      domain: op.domain || 'general',
      triggers: Array.isArray(op.triggers) ? op.triggers : [slug],
      inputs: Array.isArray(op.inputs) ? op.inputs : [],
      outputs: Array.isArray(op.outputs) ? op.outputs : [],
      verification: Array.isArray(op.verification) ? op.verification : [],
      entities: Array.isArray(op.entities) ? op.entities : [],
      derived_from: withReceiptProvenance(op.derived_from),
      tags: Array.isArray(op.tags) ? op.tags : ['skill'],
      links: Array.isArray(op.links) ? op.links : [],
      sensitivity: op.sensitivity || 'internal',
      trust: op.trust || 'agent',
      confidence: op.confidence !== undefined ? Number(op.confidence) : 0.9,
      observed_at: nowIso,
      last_confirmed: pubDate,
      review_after: op.review_after || null,
      supersedes: archived ? archived.histRel : null,
      pinned: Boolean(op.pinned),
      summary: op.summary || op.title
    };
    const content = formatMarkdown(meta, op.body || `# ${op.title}\n`);
    atomicWriteText(path.join(root, headRel), content);
    touched.push({
      path: headRel,
      action: archived ? 'supersede' : 'create',
      before_hash: archived ? archived.oldBeforeHash : null,
      after_hash: sha256(content)
    });
    return;
  }

  if (op.op === 'upsert_guidance') {
    const slug = slugify(op.slug);
    const headRel = `knowledge/guidance/${slug}.md`;
    const archived = archiveExistingHead(headRel, `knowledge/guidance/${slug}`, 'superseded', pubDate);
    const meta = {
      type: 'guidance',
      id: op.id || `guid-${slug}-v${archived ? 2 : 1}`,
      slug,
      title: op.title,
      status: 'active',
      domain: op.domain || 'general',
      scope: op.scope || 'all',
      priority: op.priority || 'normal',
      policy_rule: op.policy_rule,
      anti_patterns: Array.isArray(op.anti_patterns) ? op.anti_patterns : [],
      entities: Array.isArray(op.entities) ? op.entities : [],
      derived_from: withReceiptProvenance(op.derived_from),
      tags: Array.isArray(op.tags) ? op.tags : ['guidance'],
      links: Array.isArray(op.links) ? op.links : [],
      sensitivity: op.sensitivity || 'internal',
      trust: op.trust || 'agent',
      observed_at: nowIso,
      last_confirmed: pubDate,
      review_after: op.review_after || null,
      supersedes: archived ? archived.histRel : null,
      pinned: Boolean(op.pinned),
      summary: op.summary || op.policy_rule
    };
    const content = formatMarkdown(meta, op.body || `# ${op.title}\n\n${op.policy_rule}\n`);
    atomicWriteText(path.join(root, headRel), content);
    touched.push({
      path: headRel,
      action: archived ? 'supersede' : 'create',
      before_hash: archived ? archived.oldBeforeHash : null,
      after_hash: sha256(content)
    });
    return;
  }

  if (op.op === 'upsert_decision') {
    const decId = String(op.id);
    const headRel = `knowledge/decisions/${decId}.md`;
    const archived = archiveExistingHead(headRel, `knowledge/decisions/${decId}`, 'superseded', pubDate);
    const meta = {
      type: 'decision',
      id: decId,
      title: op.title,
      status: 'accepted',
      decided_at: op.decided_at || pubDate,
      decided_by: context.publisher,
      domain: op.domain || 'architecture',
      summary: op.summary,
      entities: Array.isArray(op.entities) ? op.entities : [],
      derived_from: withReceiptProvenance(op.derived_from),
      consequences: Array.isArray(op.consequences) ? op.consequences : [],
      tags: Array.isArray(op.tags) ? op.tags : ['decision'],
      links: Array.isArray(op.links) ? op.links : [],
      sensitivity: op.sensitivity || 'internal',
      supersedes: archived ? archived.histRel : null,
      pinned: Boolean(op.pinned)
    };
    const content = formatMarkdown(meta, op.body || `# ${decId}: ${op.title}\n\n${op.summary}\n`);
    atomicWriteText(path.join(root, headRel), content);
    touched.push({
      path: headRel,
      action: archived ? 'supersede' : 'create',
      before_hash: archived ? archived.oldBeforeHash : null,
      after_hash: sha256(content)
    });
    return;
  }

  if (op.op === 'upsert_note') {
    const kind = slugify(op.kind || 'memories');
    const slug = slugify(op.slug);
    const rel = `knowledge/notes/${kind}/${slug}.md`;
    const beforeHash = fileHashOrNull(path.join(root, rel));
    const meta = {
      type: 'note',
      id: `note-${kind}-${slug}`,
      kind: kind === 'memories' ? 'memory' : (kind === 'projects' ? 'project' : kind),
      title: op.title,
      authoritative: false,
      entities: Array.isArray(op.entities) ? op.entities : [],
      tags: Array.isArray(op.tags) ? op.tags : [kind],
      links: Array.isArray(op.links) ? op.links : [],
      sensitivity: op.sensitivity || 'internal',
      summary: op.summary || op.title,
      updated: today()
    };
    const content = formatMarkdown(meta, op.body || `# ${op.title}\n`);
    atomicWriteText(path.join(root, rel), content);
    touched.push({
      path: rel,
      action: beforeHash ? 'update' : 'create',
      before_hash: beforeHash,
      after_hash: sha256(content)
    });
  }
}

function publishProposal(root, opts = {}) {
  return withWriteLock(root, () => {
    const manifest = loadManifest(root);
    const policy = loadPolicy(root);
    const proposal = findProposal(root, opts.proposalId);
    if (!proposal) throw new Error(`Proposal not found: ${opts.proposalId}`);
    if (!opts.yes) throw new Error('Publish requires explicit --yes confirmation.');
    if (proposal.meta.status === 'published') {
      throw new Error(`Proposal ${opts.proposalId} is already published.`);
    }
    if (proposal.meta.status !== 'approved') {
      throw new Error(`Proposal ${opts.proposalId} must be approved before publishing (current: ${proposal.meta.status}).`);
    }

    const publisher = opts.publisher || 'agent-reviewer-00000002';
    const nsPolicy = getNamespacePolicy(policy, proposal.meta.namespace);
    const allowedReviewers = Array.isArray(nsPolicy.allowed_reviewers) ? nsPolicy.allowed_reviewers : ['reviewer', 'owner'];
    if (!allowedReviewers.some((r) => hasRole(policy, publisher, r))) {
      throw new Error(`Publisher "${publisher}" lacks authority for namespace "${proposal.meta.namespace}".`);
    }

    validateOps(proposal.meta.ops);
    const expectedHash = computeProposalHash(proposal.meta);
    if (proposal.meta.content_hash !== expectedHash) {
      throw new Error(`Proposal content hash tampered: recorded ${proposal.meta.content_hash}, computed ${expectedHash}.`);
    }

    // Verify independent reviews bound to content_hash
    const allReviews = scanRecords(root, 'factory/reviews', 'review');
    const validApprovals = allReviews.filter((r) => {
      if (r.meta.proposal_id !== proposal.meta.id) return false;
      if (r.meta.verdict !== 'approved') return false;
      if (r.meta.proposal_content_hash !== expectedHash) return false;
      if (!manifest.settings?.self_approval_allowed && r.meta.reviewer_id === proposal.meta.proposer_id) return false;
      return true;
    });
    const requiredApprovals = Number(proposal.meta.required_approvals || nsPolicy.required_approvals || 1);
    if (validApprovals.length < requiredApprovals) {
      throw new Error(
        `Insufficient valid hash-bound approvals: found ${validApprovals.length}, required ${requiredApprovals}.`
      );
    }

    // Zero-copy shadow validation (metadata only, never copies sources/)
    const shadowErrors = shadowValidateOps(root, proposal.meta);
    if (shadowErrors.length) {
      throw new Error(`Shadow validation failed:\n- ${shadowErrors.join('\n- ')}`);
    }

    const nowIso = utcNowIso();
    const rcptId = makeRecordId('rcpt-publish', proposal.meta.id.slice(0, 18), nowIso);
    const rcptRel = `factory/receipts/${rcptId}.md`;
    const touched = [];

    for (const op of proposal.meta.ops) {
      applyOpToDisk(root, op, { nowIso, publisher, receiptRel: rcptRel }, touched);
    }

    // Resolve linked signals
    const resolvedSignals = [];
    const signals = scanRecords(root, 'factory/signals', 'signal');
    for (const sid of proposal.meta.resolves_signals || []) {
      const sig = signals.find((s) => s.meta.id === sid);
      if (sig && sig.meta.status !== 'resolved') {
        const beforeSig = sha256(sig.raw);
        const nextSigMeta = {
          ...sig.meta,
          status: 'resolved',
          proposal_id: proposal.meta.id,
          resolved_at: nowIso,
          resolved_by_receipt: rcptId,
          resolution_note: `Resolved by publishing ${proposal.meta.id}.`
        };
        const nextSigContent = formatMarkdown(nextSigMeta, sig.body);
        atomicWriteText(sig.fullPath, nextSigContent);
        touched.push({ path: sig.path, action: 'resolve', before_hash: beforeSig, after_hash: sha256(nextSigContent) });
        resolvedSignals.push(sid);
      }
    }

    // Update proposal status to published
    const beforeProp = sha256(proposal.raw);
    const updatedPropMeta = {
      ...proposal.meta,
      status: 'published',
      published_receipt_id: rcptId
    };
    const nextPropContent = formatMarkdown(updatedPropMeta, proposal.body);
    atomicWriteText(proposal.fullPath, nextPropContent);
    touched.push({ path: proposal.path, action: 'publish', before_hash: beforeProp, after_hash: sha256(nextPropContent) });

    // Write unified receipt
    const rcptMeta = {
      type: 'receipt',
      id: rcptId,
      mode: 'proposal_publish',
      status: 'committed',
      idempotency_key: `publish:${proposal.meta.id}:${expectedHash}`,
      actor_id: publisher,
      proposer_id: proposal.meta.proposer_id,
      proposal_id: proposal.meta.id,
      review_ids: validApprovals.map((r) => r.meta.id),
      resolved_signals: resolvedSignals,
      created_at: nowIso,
      committed_at: nowIso,
      parent_revision: gitHeadSha(root),
      ops: proposal.meta.ops,
      touched_files: touched
    };
    atomicWriteText(
      path.join(root, rcptRel),
      formatMarkdown(rcptMeta, `Published proposal \`${proposal.meta.id}\` (${proposal.meta.title}).`)
    );

    return {
      published: true,
      proposal_id: proposal.meta.id,
      receipt_id: rcptId,
      receipt_path: rcptRel,
      resolved_signals: resolvedSignals,
      touched_files: touched
    };
  });
}

module.exports = {
  SUPPORTED_OPS,
  validateOps,
  createProposal,
  reviewProposal,
  publishProposal,
  shadowValidateOps
};
