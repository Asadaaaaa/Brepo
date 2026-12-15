import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BREPO_DIR = process.env.BREPO_DIR || '<PATH_TO_YOUR_BREPO>';
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const LOG_FILE = join(SCRIPT_DIR, '..', 'sync.log');

const args = process.argv.slice(2);
const isHook = args.includes('--hook');
const customMsg = args.find((a) => !a.startsWith('--'));

function logError(err) {
  const ts = new Date().toISOString();
  const msg = err instanceof Error ? `${err.message}\n${err.stderr?.toString() || ''}` : String(err);
  try {
    appendFileSync(LOG_FILE, `[${ts}] ${msg.trim()}\n`);
  } catch {
    // Ignore logging errors
  }
}

function run(cmd, cmdArgs, cwd = BREPO_DIR) {
  return execFileSync(cmd, cmdArgs, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 20000,
  }).trim();
}

function main() {
  if (isHook) {
    try {
      readFileSync(0, 'utf8');
    } catch {
      // Ignore if stdin is empty/closed
    }
  }

  if (!BREPO_DIR || BREPO_DIR.includes('<PATH_TO_YOUR_BREPO>')) {
    throw new Error('BREPO_DIR is not configured. Set BREPO_DIR env var or replace <PATH_TO_YOUR_BREPO>.');
  }

  const status = run('git', ['status', '--porcelain']);
  if (!status) {
    if (isHook) {
      process.stdout.write('{}\n');
    } else {
      console.log('Brepo is already clean. Nothing to sync.');
    }
    return;
  }

  // 1. Pull latest origin/main first (avoids conflicts on auto-generated brain-data.js / INDEX.md)
  try {
    run('git', ['pull', '--rebase', '--autostash', 'origin', 'main']);
  } catch (pullErr) {
    logError(pullErr);
  }

  // 2. Rebuild brain-data.js and INDEX.md
  run('node', ['build.js']);

  // 3. Stage all changes
  run('git', ['add', '-A']);

  // 4. Check if anything is actually staged
  let hasStaged = true;
  try {
    run('git', ['diff', '--cached', '--quiet']);
    hasStaged = false;
  } catch {
    hasStaged = true;
  }

  if (hasStaged) {
    const commitMsg = customMsg || 'chore(brepo): auto-sync brain update';
    run('git', ['commit', '-m', commitMsg]);
    run('git', ['push', 'origin', 'main']);
  }

  if (isHook) {
    process.stdout.write('{}\n');
  } else {
    console.log('Brepo built, committed, and pushed to origin/main.');
  }
}

try {
  main();
} catch (err) {
  logError(err);
  if (isHook) {
    process.stdout.write('{}\n');
    process.exit(0);
  } else {
    console.error('Sync failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
