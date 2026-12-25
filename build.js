#!/usr/bin/env node
/**
 * Brepo v2.0 Build Engine (Zero-dependency, Node & Bun compatible)
 * Thin entrypoint delegating to tools/lib/rebuild.js so existing workflows
 * (`node build.js`, GitHub Actions, Antigravity plugin) continue seamlessly.
 */

'use strict';

const { rebuildVault } = require('./tools/lib/rebuild');

const res = rebuildVault(__dirname);
console.log(
  `Brepo build complete: ${res.nodes} nodes, ${res.links} links (${res.strongLinks} strong, ${res.lineageLinks} lineage, ${res.supersedesLinks} supersedes, ${res.weakLinks} weak). Open signals: ${res.openSignals}, pending proposals: ${res.pendingProposals}, lint: ${res.lintOk ? 'CLEAN' : `${res.errors.length} error(s)`}.`
);
if (!res.lintOk) {
  for (const err of res.errors) console.error(`LINT ERROR: ${err}`);
  process.exitCode = 1;
}
