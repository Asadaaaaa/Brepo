'use strict';

const fs = require('fs');
const path = require('path');
const { formatMarkdown } = require('./yaml-io');
const { withWriteLock } = require('./locking');
const { sha256 } = require('./hash');
const {
  utcNowIso,
  atomicWriteText,
  loadPolicy,
  defaultOwnerActor,
  scanRecords,
  makeRecordId,
  gitHeadSha
} = require('./model');

function archiveLedger(root, opts = {}) {
  return withWriteLock(root, () => {
    const before = String(opts.before || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(before)) {
      throw new Error('archive-ledger requires --before YYYY-MM-DD.');
    }

    const signals = scanRecords(root, 'factory/signals', 'signal');
    const receipts = scanRecords(root, 'factory/receipts', 'receipt');
    const referencedReceipts = new Set();
    for (const r of scanRecords(root, 'knowledge')) {
      const derived = Array.isArray(r.meta.derived_from) ? r.meta.derived_from : [];
      for (const ref of derived) referencedReceipts.add(String(ref));
    }

    const oldSignals = signals.filter((s) => {
      const closed = s.meta.status === 'resolved' || s.meta.status === 'dismissed';
      const stamp = String(s.meta.resolved_at || s.meta.created_at || '').slice(0, 10);
      return closed && stamp && stamp < before;
    });

    const oldReceipts = receipts.filter((r) => {
      const stamp = String(r.meta.committed_at || r.meta.created_at || '').slice(0, 10);
      return stamp && stamp < before && !referencedReceipts.has(r.path);
    });

    const grouped = new Map();
    for (const item of [...oldSignals, ...oldReceipts]) {
      const dateStr = String(item.meta.resolved_at || item.meta.committed_at || item.meta.created_at || before).slice(0, 10);
      const year = dateStr.slice(0, 4);
      if (!grouped.has(year)) grouped.set(year, []);
      grouped.get(year).push(item);
    }

    if (!opts.yes) {
      return {
        dry_run: true,
        before,
        would_archive_signals: oldSignals.length,
        would_archive_receipts: oldReceipts.length,
        years: Array.from(grouped.keys()).sort()
      };
    }

    const policy = loadPolicy(root);
    const actor = opts.actor || defaultOwnerActor(policy);
    const nowIso = utcNowIso();
    const touched = [];
    const archivePaths = [];

    for (const [year, items] of grouped.entries()) {
      const archRel = `factory/archives/ledger-${year}.md`;
      const archFull = path.join(root, archRel);
      const prevRaw = fs.existsSync(archFull) ? fs.readFileSync(archFull, 'utf8') : '';
      const entries = items.map((it) => ({
        path: it.path,
        type: it.meta.type,
        id: it.meta.id,
        digest: sha256(it.raw)
      }));

      const section = [
        `## Rollup ${nowIso} (before ${before})`,
        '',
        ...entries.map((e) => `- \`${e.type}\` \`${e.id}\` (\`${e.path}\`) — \`${e.digest}\``),
        ''
      ].join('\n');

      const mergedBody = `${prevRaw ? prevRaw.replace(/^---[\s\S]*?---\n+/, '') + '\n' : '# Archived Ledger Rollup\n\n'}${section}`;
      const archContent = formatMarkdown(
        {
          type: 'ledger-archive',
          year: Number(year),
          updated: nowIso,
          rollup_digest: sha256(mergedBody)
        },
        mergedBody
      );
      atomicWriteText(archFull, archContent);
      archivePaths.push(archRel);
      touched.push({ path: archRel, action: prevRaw ? 'update' : 'create', before_hash: prevRaw ? sha256(prevRaw) : null, after_hash: sha256(archContent) });

      for (const it of items) {
        const beforeH = sha256(it.raw);
        fs.unlinkSync(it.fullPath);
        touched.push({ path: it.path, action: 'archive', before_hash: beforeH, after_hash: null });
      }
    }

    const rcptId = makeRecordId('rcpt-archive', before, nowIso);
    const rcptRel = `factory/receipts/${rcptId}.md`;
    const rcptMeta = {
      type: 'receipt',
      id: rcptId,
      mode: 'signal_triage',
      status: 'committed',
      actor_id: actor,
      created_at: nowIso,
      committed_at: nowIso,
      parent_revision: gitHeadSha(root),
      touched_files: touched
    };
    atomicWriteText(path.join(root, rcptRel), formatMarkdown(rcptMeta, `Archived ${oldSignals.length} signal(s) and ${oldReceipts.length} receipt(s) before ${before}.`));

    return {
      dry_run: false,
      before,
      archived_signals: oldSignals.length,
      archived_receipts: oldReceipts.length,
      archives: archivePaths,
      receipt_id: rcptId,
      receipt_path: rcptRel
    };
  });
}

module.exports = {
  archiveLedger
};
