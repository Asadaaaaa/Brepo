'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { loadManifest } = require('./model');
const { syncProjects } = require('./projects');
const { rebuildVault } = require('./rebuild');
const { lintVault } = require('./lint');
const { detectCurrentDevice } = require('./devices');

function git(root, args, { allowFail = false } = {}) {
  try {
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 20000
    }).trim();
  } catch (err) {
    if (allowFail) return null;
    throw new Error(`git ${args.join(' ')} failed: ${err.stderr?.toString().trim() || err.message}`);
  }
}

function hasRemoteOrigin(root) {
  return Boolean(git(root, ['remote', 'get-url', 'origin'], { allowFail: true }));
}

async function brepoSync(root, opts = {}) {
  const manifest = loadManifest(root);
  const device = detectCurrentDevice(root);
  const steps = [];

  if (opts.setup) {
    // Configure optional sparse-checkout based on devices.yaml if present
    if (Array.isArray(device.sparse_exclude) && device.sparse_exclude.length) {
      git(root, ['sparse-checkout', 'init', '--cone'], { allowFail: true });
      steps.push(`sparse-checkout configured for ${device.id}`);
    }
    git(root, ['config', 'pull.rebase', 'true'], { allowFail: true });
    steps.push('configured pull.rebase=true');
  }

  // 1. Pull latest from origin (conflict-free autostash rebase)
  if (!opts.noGit && hasRemoteOrigin(root)) {
    const pulled = git(root, ['pull', '--rebase', '--autostash', 'origin', 'HEAD'], { allowFail: true });
    steps.push(pulled !== null ? 'git pull --rebase' : 'git pull skipped (offline or conflict)');
  }

  // 2. Read-only project workspace activity sync -> factory/activity/<device>.json
  const projSync = await syncProjects(root);
  steps.push(`project sync (${projSync.device_id}: ${projSync.present_count}/${projSync.synced_count} local)`);

  // 3. Rebuild derived read models (local on all devices)
  const rebuildRes = rebuildVault(root);
  steps.push(`rebuild (${rebuildRes.nodes} nodes)`);

  // 4. Strict lint check before committing
  const lint = lintVault(root, { strict: true });
  if (!lint.ok && !opts.force) {
    return { ok: false, stage: 'lint', steps, lint };
  }

  // 5. Commit & push tracked changes (generated outputs skipped automatically if generated_policy=local)
  if (!opts.noGit) {
    const status = git(root, ['status', '--porcelain'], { allowFail: true });
    if (status) {
      git(root, ['add', '-A']);
      const staged = git(root, ['diff', '--cached', '--name-only'], { allowFail: true });
      if (staged) {
        const msg = opts.message || `chore(brepo): sync [${device.id}]`;
        git(root, ['commit', '-m', msg]);
        steps.push(`committed: ${msg}`);
        if (hasRemoteOrigin(root) && !opts.noPush) {
          git(root, ['push', 'origin', 'HEAD'], { allowFail: true });
          steps.push('pushed to origin');
        }
      }
    } else {
      steps.push('working tree clean');
    }
  }

  return {
    ok: true,
    device_id: device.id,
    generated_policy: manifest.settings?.generated_policy || 'local',
    steps,
    lint_ok: lint.ok
  };
}

module.exports = {
  brepoSync
};
