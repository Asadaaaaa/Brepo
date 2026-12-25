'use strict';

const fs = require('fs');
const path = require('path');

const activeLocks = new Map();

function sleepSync(ms) {
  try {
    const sab = new SharedArrayBuffer(4);
    const view = new Int32Array(sab);
    Atomics.wait(view, 0, 0, ms);
  } catch (_) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Fallback busy wait if SharedArrayBuffer is unavailable
    }
  }
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

function withWriteLock(root, fn, options = {}) {
  const timeoutMs = options.timeoutMs ?? 8000;
  const staleMs = options.staleMs ?? 30000;
  const lockDir = path.join(root, 'factory', '_staging');
  const lockFile = path.join(lockDir, '.kf.lock');
  const key = path.resolve(lockFile);

  // Re-entrant in the same process
  const depth = activeLocks.get(key) || 0;
  if (depth > 0) {
    activeLocks.set(key, depth + 1);
    try {
      return fn();
    } finally {
      activeLocks.set(key, depth);
    }
  }

  fs.mkdirSync(lockDir, { recursive: true });
  const deadline = Date.now() + timeoutMs;
  let fd = null;

  while (fd === null) {
    try {
      fd = fs.openSync(lockFile, 'wx');
      const payload = JSON.stringify({
        pid: process.pid,
        acquiredAt: new Date().toISOString()
      });
      fs.writeSync(fd, payload);
      fs.closeSync(fd);
    } catch (err) {
      if (!err || err.code !== 'EEXIST') throw err;
      // Check stale lock
      try {
        const raw = fs.readFileSync(lockFile, 'utf8');
        const info = JSON.parse(raw);
        const age = Date.now() - Date.parse(info.acquiredAt || 0);
        if (!isPidAlive(info.pid) || age > staleMs) {
          fs.unlinkSync(lockFile);
          continue;
        }
      } catch (_) {
        // Retry if unreadable/stale
        try {
          const stat = fs.statSync(lockFile);
          if (Date.now() - stat.mtimeMs > staleMs) {
            fs.unlinkSync(lockFile);
            continue;
          }
        } catch (__) {
          continue;
        }
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for write lock: ${lockFile}`);
      }
      sleepSync(40);
    }
  }

  activeLocks.set(key, 1);
  try {
    return fn();
  } finally {
    activeLocks.delete(key);
    try {
      fs.unlinkSync(lockFile);
    } catch (_) {
      // Lock file already removed
    }
  }
}

module.exports = {
  withWriteLock
};
