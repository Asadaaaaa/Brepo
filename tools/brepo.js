#!/usr/bin/env node
/**
 * Brepo v2.0 Knowledge Factory CLI (Zero-dependency, Node & Bun compatible)
 * Usage: node tools/brepo.js <command> [options] [--json]
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { parseYaml } = require('./lib/yaml-io');
const { ensureVaultDirs, atomicWriteText, SPEC_VERSION, PROTOCOL } = require('./lib/model');
const { captureSignal, captureEvent, dismissSignal } = require('./lib/capture');
const { rememberFact, forgetFact, writeNote } = require('./lib/personal');
const { createProposal, reviewProposal, publishProposal } = require('./lib/governance');
const { curateScan, buildSleepPack } = require('./lib/curate');
const { archiveLedger } = require('./lib/compact');
const { migrateV1Vault } = require('./lib/migrate');
const { buildSearchIndex, searchHybrid } = require('./lib/search');
const { queryFacts, querySkills, queryGuidance, queryDecisions, queryWhy, queryGraph } = require('./lib/query');
const { buildBootstrap } = require('./lib/bootstrap');
const { exportOkf, importOkf } = require('./lib/okf');
const { lintVault } = require('./lib/lint');
const { rebuildVault } = require('./lib/rebuild');
const {
  listProjects,
  createProject,
  registerProject,
  syncProjects,
  scanProjects,
  discoverProjects,
  importFromDiscovery,
  buildProjectBrief,
  addTodo,
  completeTodo,
  addAppointment,
  getSchedule,
  relocateProject
} = require('./lib/projects');
const { loadDevicesConfig, addOrUpdateDevice, setDeviceProjectOverride, detectCurrentDevice } = require('./lib/devices');
const { brepoSync } = require('./lib/sync');

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx !== -1) {
        flags[token.slice(2, eqIdx)] = token.slice(eqIdx + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          if (flags[key] !== undefined) {
            flags[key] = Array.isArray(flags[key]) ? [...flags[key], next] : [flags[key], next];
          } else {
            flags[key] = next;
          }
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags };
}

function asArray(val) {
  if (val === undefined || val === null || val === false) return [];
  if (Array.isArray(val)) return val.flatMap((v) => String(v).split(',')).map((s) => s.trim()).filter(Boolean);
  return String(val).split(',').map((s) => s.trim()).filter(Boolean);
}

function loadOpsFile(filePath) {
  const raw = fs.readFileSync(path.resolve(filePath), 'utf8');
  if (filePath.endsWith('.json')) {
    return JSON.parse(raw);
  }
  const parsed = parseYaml(raw);
  return Array.isArray(parsed) ? parsed : (parsed.ops || []);
}

function outputResult(result, flags, humanText) {
  if (flags.json) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } else if (humanText !== undefined) {
    process.stdout.write(String(humanText).trimEnd() + '\n');
  } else {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  }
}

function initVault(targetDir, profile = 'personal') {
  const absRoot = path.resolve(targetDir);
  ensureVaultDirs(absRoot);
  const schemaSrc = path.join(__dirname, '..', 'factory', 'schema');
  const schemaDst = path.join(absRoot, 'factory', 'schema');
  if (path.resolve(schemaSrc) !== path.resolve(schemaDst) && fs.existsSync(schemaSrc)) {
    for (const file of fs.readdirSync(schemaSrc)) {
      const dst = path.join(schemaDst, file);
      if (!fs.existsSync(dst)) {
        let content = fs.readFileSync(path.join(schemaSrc, file), 'utf8');
        if (file === 'manifest.yaml') {
          content = content.replace(/^profile:\s*.+$/m, `profile: ${profile}`);
        }
        atomicWriteText(dst, content);
      }
    }
  }
  const entPath = path.join(absRoot, 'knowledge', 'entities.md');
  if (!fs.existsSync(entPath)) {
    atomicWriteText(
      entPath,
      `---\ntype: entity-registry\nid: entity-registry\ntitle: Entity Registry\nupdated: "${new Date().toISOString().slice(0, 10)}"\nentities: []\n---\n\n# Entity Registry\n`
    );
  }
  const rebuild = rebuildVault(absRoot);
  return { root: absRoot, profile, spec_version: SPEC_VERSION, protocol: PROTOCOL, rebuild };
}

function printHelp() {
  console.log(`Brepo v${SPEC_VERSION} Knowledge Factory CLI

Commands:
  init <dir> [--profile personal|standard]
  remember --entity <e> --predicate <p> --value <v> [--trust owner|agent] [--pinned] [--sensitivity public|internal|private] [--entity-kind k] [--entity-display name]
  forget --entity <e> --predicate <p> [--reason text]
  note --title <t> [--slug s] [--kind memories|projects|profile] [--body text] [--entities a,b] [--tags a,b]
  capture signal --kind <k> --severity <low|medium|high> --namespace <ns> --summary <s> [--emitted-by id] [--entities a,b] [--evidence path]
  capture event --summary <s> [--recorded-by id] [--entities a,b] [--sources path]
  dismiss signal <id> [--reason text]
  curate scan [--emit-signals] [--emitted-by id]
  curate sleep-pack [--emit-signals] [--emitted-by id]
  propose create --title <t> --namespace <ns> --ops-file <json|yaml> [--proposer id] [--resolves-signals a,b]
  review <approve|reject|request-changes> --proposal-id <id> --reviewer <id> [--comment text]
  publish --proposal-id <id> --publisher <id> --yes [--rebuild]
  query facts [--entity e] [--predicate p] [--as-of YYYY-MM-DD] [--include-history]
  query skills [--trigger t] [--domain d]
  query guidance [--scope s] [--priority p]
  query decisions [--domain d] [--as-of YYYY-MM-DD]
  query why [type] <id>
  query search <query> [--hybrid] [--include-notes] [--include-sources] [--as-of YYYY-MM-DD] [--limit N]
  query graph <node> [--depth N] [--to target] [--as-of YYYY-MM-DD]
  bootstrap [--profile personal|default|executor|curator] [--max-tokens N] [--budget-chars N]
  index build [--embeddings] [--ollama-url url] [--embedding-model name]
  lint [--strict] [--forgiving]
  export-okf <outDir>
  import-okf <inDir>
  archive-ledger --before YYYY-MM-DD [--yes]
  migrate [--dry-run]
  sync [--setup] [--no-git] [--no-push] [--message text]
  device list | add --id <id> --projects-root <path> [--hostname h]
  project new <slug> --category <cat> --ownership <own> --title <t> --summary <s> [--priority P0-P3] [--create-dir] [--mini]
  project register <slug> --path <dir> [--category c] [--ownership o] [--summary s]
  project link <slug> <path>
  project discover --from <dir>
  project import [--apply]
  project scan [--workspace dir]
  project sync [slug]
  project list [--category c] [--ownership o] [--priority p] [--status s] [--stakeholder name]
  project brief <slug> [--include-private]
  project todo add <slug> --title <t> [--priority P0-P3] [--due YYYY-MM-DD] [--assignee name]
  project todo done <slug> <todoId>
  project appoint add <slug> --title <t> --at <iso> [--with name] [--location loc]
  project schedule [--days 14]
  project relocate <slug> [--to dir] [--apply] [--undo]
  rebuild

Global flags:
  --vault <dir>   Target vault path (defaults to Brepo root)
  --json          Output structured JSON`);
}

async function main() {
  const { positionals, flags } = parseArgs(process.argv.slice(2));
  const cmd = positionals[0];
  const sub = positionals[1];
  const root = path.resolve(flags.vault || path.join(__dirname, '..'));

  if (!cmd || cmd === 'help' || flags.help) {
    printHelp();
    return;
  }

  switch (cmd) {
    case 'init': {
      const target = positionals[1];
      if (!target) throw new Error('init requires a target directory.');
      const res = initVault(target, flags.profile || 'personal');
      outputResult(res, flags, `Initialized Brepo v${SPEC_VERSION} vault at ${res.root} (profile: ${res.profile}).`);
      return;
    }

    case 'remember': {
      const res = rememberFact(root, {
        entity: flags.entity,
        predicate: flags.predicate,
        value: flags.value,
        trust: flags.trust || 'owner',
        pinned: Boolean(flags.pinned),
        sensitivity: flags.sensitivity || 'internal',
        entityKind: flags['entity-kind'],
        entityDisplay: flags['entity-display'],
        entitySummary: flags['entity-summary'],
        validFrom: flags['valid-from'],
        reviewAfter: flags['review-after'],
        confidence: flags.confidence !== undefined ? Number(flags.confidence) : undefined,
        summary: flags.summary,
        body: flags.body,
        actor: flags.actor
      });
      if (flags.rebuild !== false) rebuildVault(root);
      outputResult(res, flags, `Remembered ${res.meta.entity}.${res.meta.predicate} = "${res.meta.value}" (${res.path}). Receipt: ${res.receipt_id}`);
      return;
    }

    case 'forget': {
      const res = forgetFact(root, {
        entity: flags.entity,
        predicate: flags.predicate,
        reason: flags.reason,
        actor: flags.actor,
        date: flags.date
      });
      if (flags.rebuild !== false) rebuildVault(root);
      outputResult(res, flags, `Retracted ${flags.entity}.${flags.predicate} -> ${res.archived_path}. Receipt: ${res.receipt_id}`);
      return;
    }

    case 'note': {
      const res = writeNote(root, {
        slug: flags.slug,
        title: flags.title,
        kind: flags.kind || 'memories',
        body: flags.body,
        entities: asArray(flags.entities),
        tags: asArray(flags.tags),
        links: asArray(flags.links),
        sensitivity: flags.sensitivity || 'internal',
        summary: flags.summary,
        actor: flags.actor
      });
      if (flags.rebuild !== false) rebuildVault(root);
      outputResult(res, flags, `Saved non-authoritative note ${res.path}. Receipt: ${res.receipt_id}`);
      return;
    }

    case 'capture': {
      if (sub === 'signal') {
        const res = captureSignal(root, {
          emittedBy: flags['emitted-by'] || flags.actor,
          kind: flags.kind || 'gap',
          severity: flags.severity || 'medium',
          targetNamespace: flags['target-namespace'] || flags.namespace || 'facts',
          summary: flags.summary,
          entities: asArray(flags.entities),
          relatedPaths: asArray(flags['related-paths']),
          evidence: asArray(flags.evidence),
          idempotencyKey: flags['idempotency-key'],
          body: flags.body
        });
        outputResult(res, flags, res.deduplicated ? `Signal already open: ${res.id}` : `Captured signal ${res.id} (${res.path})`);
        return;
      }
      if (sub === 'event') {
        const res = captureEvent(root, {
          recordedBy: flags['recorded-by'] || flags.actor,
          summary: flags.summary,
          entities: asArray(flags.entities),
          sources: asArray(flags.sources),
          tags: asArray(flags.tags),
          occurredAt: flags['occurred-at'],
          sensitivity: flags.sensitivity || 'internal',
          body: flags.body
        });
        outputResult(res, flags, `Captured event ${res.id} (${res.path})`);
        return;
      }
      throw new Error(`Unknown capture subcommand: ${sub}. Use "signal" or "event".`);
    }

    case 'dismiss': {
      if (sub === 'signal' && positionals[2]) {
        const res = dismissSignal(root, positionals[2], { reason: flags.reason, actor: flags.actor });
        outputResult(res, flags, `Dismissed signal ${positionals[2]}. Receipt: ${res.receipt_id}`);
        return;
      }
      throw new Error('Usage: dismiss signal <id> [--reason text]');
    }

    case 'curate': {
      if (sub === 'scan') {
        const res = curateScan(root, {
          emitSignals: Boolean(flags['emit-signals']),
          emittedBy: flags['emitted-by']
        });
        const lines = [
          `Scan complete (${res.scanned_at}): ${res.counts.findings} finding(s), ${res.counts.signals_created} signal(s) created.`,
          ...res.findings.map((f) => `- [${f.severity}] (${f.kind}) ${f.summary}`)
        ];
        outputResult(res, flags, lines.join('\n'));
        return;
      }
      if (sub === 'sleep-pack') {
        const res = buildSleepPack(root, {
          emitSignals: Boolean(flags['emit-signals']),
          emittedBy: flags['emitted-by']
        });
        outputResult(res, flags, res.markdown);
        return;
      }
      throw new Error(`Unknown curate subcommand: ${sub}. Use "scan" or "sleep-pack".`);
    }

    case 'propose': {
      if (sub !== 'create') throw new Error('Usage: propose create --title <t> --namespace <ns> --ops-file <file>');
      if (!flags['ops-file']) throw new Error('propose create requires --ops-file <json|yaml>.');
      const ops = loadOpsFile(flags['ops-file']);
      const res = createProposal(root, {
        title: flags.title,
        namespace: flags.namespace || 'mixed',
        proposer: flags.proposer || 'agent-curator-00000003',
        resolvesSignals: asArray(flags['resolves-signals']),
        ops,
        body: flags.body
      });
      outputResult(res, flags, `Created proposal ${res.id} (${res.path})\ncontent_hash: ${res.content_hash}`);
      return;
    }

    case 'review': {
      const verdictMap = { approve: 'approved', reject: 'rejected', 'request-changes': 'changes_requested' };
      const verdict = verdictMap[sub];
      if (!verdict) throw new Error('Usage: review <approve|reject|request-changes> --proposal-id <id> --reviewer <id>');
      const res = reviewProposal(root, {
        proposalId: flags['proposal-id'],
        reviewer: flags.reviewer,
        verdict,
        comment: flags.comment
      });
      outputResult(res, flags, `Recorded ${verdict} review ${res.review_id} for ${res.proposal_id}`);
      return;
    }

    case 'publish': {
      const res = publishProposal(root, {
        proposalId: flags['proposal-id'],
        publisher: flags.publisher,
        yes: Boolean(flags.yes)
      });
      if (flags.rebuild) {
        res.rebuild = rebuildVault(root);
      }
      outputResult(res, flags, `Published ${res.proposal_id}. Receipt: ${res.receipt_id}`);
      return;
    }

    case 'query': {
      if (sub === 'facts') {
        const res = queryFacts(root, {
          entity: flags.entity,
          predicate: flags.predicate,
          asOf: flags['as-of'],
          includeHistory: Boolean(flags['include-history'])
        });
        outputResult(res, flags, res.map((f) => `${f.entity}.${f.predicate} = ${f.value} [${f.status}, ${f.valid_from}..${f.valid_until || 'now'}]`).join('\n') || 'No matching facts.');
        return;
      }
      if (sub === 'skills') {
        const res = querySkills(root, { trigger: flags.trigger, domain: flags.domain });
        outputResult(res, flags, res.map((s) => `${s.slug} (${s.path}): ${s.summary}`).join('\n') || 'No matching skills.');
        return;
      }
      if (sub === 'guidance') {
        const res = queryGuidance(root, { scope: flags.scope, priority: flags.priority });
        outputResult(res, flags, res.map((g) => `[${g.priority}/${g.scope}] ${g.slug}: ${g.policy_rule}`).join('\n') || 'No matching guidance.');
        return;
      }
      if (sub === 'decisions') {
        const res = queryDecisions(root, { domain: flags.domain, asOf: flags['as-of'] });
        outputResult(res, flags, res.map((d) => `${d.id} (${d.decided_at}): ${d.summary}`).join('\n') || 'No matching decisions.');
        return;
      }
      if (sub === 'why') {
        const typeArg = positionals[3] ? positionals[2] : null;
        const idArg = positionals[3] || positionals[2];
        const res = queryWhy(root, typeArg, idArg);
        outputResult(res, flags, res.found ? res.chain.map((c) => `${'  '.repeat(c.depth)}[${c.relation}] (${c.type}) ${c.id} — ${c.path}`).join('\n') : `Record not found: ${idArg}`);
        return;
      }
      if (sub === 'search') {
        const q = positionals.slice(2).join(' ');
        const res = await searchHybrid(root, q, {
          hybrid: Boolean(flags.hybrid),
          includeNotes: flags['include-notes'] !== 'false',
          includeSources: Boolean(flags['include-sources']),
          asOf: flags['as-of'],
          type: flags.type,
          trust: flags.trust,
          status: flags.status,
          limit: flags.limit ? Number(flags.limit) : 15,
          ollamaUrl: flags['ollama-url']
        });
        outputResult(res, flags, `[${res.engine}]\n` + (res.results.map((r) => `(${r.score}) [${r.type}] ${r.title} — ${r.path}`).join('\n') || 'No results.'));
        return;
      }
      if (sub === 'graph') {
        const start = positionals[2];
        if (!start) throw new Error('Usage: query graph <node> [--depth N] [--to target] [--as-of YYYY-MM-DD]');
        const res = queryGraph(root, start, {
          depth: flags.depth ? Number(flags.depth) : 2,
          to: flags.to,
          asOf: flags['as-of']
        });
        const lines = res.shortest_path
          ? [`Shortest path: ${res.shortest_path.join(' -> ')}`]
          : [`Nodes (${res.nodes.length}):`, ...res.nodes.map((n) => `- (d=${n.depth}) ${n.id}`)];
        outputResult(res, flags, lines.join('\n'));
        return;
      }
      throw new Error(`Unknown query subcommand: ${sub}`);
    }

    case 'bootstrap': {
      const res = buildBootstrap(root, {
        profile: flags.profile,
        maxTokens: flags['max-tokens'] ? Number(flags['max-tokens']) : undefined,
        budgetChars: flags['budget-chars'] ? Number(flags['budget-chars']) : undefined
      });
      outputResult(res, flags, res.markdown);
      return;
    }

    case 'index': {
      if (sub !== 'build') throw new Error('Usage: index build [--embeddings]');
      const res = await buildSearchIndex(root, {
        embeddings: Boolean(flags.embeddings),
        ollamaUrl: flags['ollama-url'],
        embeddingModel: flags['embedding-model']
      });
      outputResult(res, flags, `Index built: ${res.docCount} docs -> ${res.path} (fts5=${res.fts5_available}, embeddings=${res.embeddings})`);
      return;
    }

    case 'lint': {
      const res = lintVault(root, {
        strict: Boolean(flags.strict),
        forgiving: Boolean(flags.forgiving)
      });
      const lines = [
        `Lint (${res.mode}): ${res.ok ? 'PASS' : 'FAIL'} | errors=${res.error_count}, warnings=${res.warning_count}, _generated=${res.generated_status}`,
        ...res.errors.map((e) => `ERROR: ${e}`),
        ...res.warnings.map((w) => `WARN:  ${w}`)
      ];
      outputResult(res, flags, lines.join('\n'));
      if (!res.ok) process.exitCode = 1;
      return;
    }

    case 'export-okf': {
      const outDir = positionals[1] || './okf-export';
      const res = exportOkf(root, outDir);
      outputResult(res, flags, `Exported ${res.count} OKF v0.2 document(s) to ${res.outDir}`);
      return;
    }

    case 'import-okf': {
      const inDir = positionals[1];
      if (!inDir) throw new Error('Usage: import-okf <inDir>');
      const res = importOkf(root, inDir, { emittedBy: flags['emitted-by'] });
      outputResult(res, flags, `Imported ${res.imported_count} OKF document(s) to sources/okf-imports/ and emitted ${res.emitted_signals} signal(s).`);
      return;
    }

    case 'archive-ledger': {
      const res = archiveLedger(root, {
        before: flags.before,
        yes: Boolean(flags.yes),
        actor: flags.actor
      });
      outputResult(
        res,
        flags,
        res.dry_run
          ? `Dry run: would archive ${res.would_archive_signals} signal(s) and ${res.would_archive_receipts} receipt(s) before ${res.before}. Pass --yes to apply.`
          : `Archived ${res.archived_signals} signal(s) and ${res.archived_receipts} receipt(s). Receipt: ${res.receipt_id}`
      );
      return;
    }

    case 'migrate': {
      const res = migrateV1Vault(root, { dryRun: Boolean(flags['dry-run']), actor: flags.actor });
      outputResult(
        res,
        flags,
        res.dry_run
          ? `Dry run: ${res.operations.length} file(s) would be migrated.`
          : `Migrated ${res.migrated} file(s).${res.receipt_id ? ` Receipt: ${res.receipt_id}` : ''}`
      );
      return;
    }

    case 'sync': {
      const res = await brepoSync(root, {
        setup: Boolean(flags.setup),
        noGit: Boolean(flags['no-git']),
        noPush: Boolean(flags['no-push']),
        force: Boolean(flags.force),
        message: flags.message
      });
      outputResult(res, flags, `Sync (${res.device_id}, policy=${res.generated_policy}): ${res.ok ? 'OK' : 'FAILED'}\n- ${res.steps.join('\n- ')}`);
      if (!res.ok) process.exitCode = 1;
      return;
    }

    case 'device': {
      if (sub === 'list' || !sub) {
        const cfg = loadDevicesConfig(root);
        const cur = detectCurrentDevice(root);
        outputResult({ current: cur, devices: cfg.devices }, flags, `Current: ${cur.id} (${cur.matchedBy})\n` + (cfg.devices.map((d) => `- ${d.id}: ${d.projects_root}`).join('\n') || 'No devices registered yet.'));
        return;
      }
      if (sub === 'add') {
        const entry = addOrUpdateDevice(root, {
          id: flags.id,
          hostname: flags.hostname,
          projectsRoot: flags['projects-root'],
          sparseExclude: asArray(flags['sparse-exclude'])
        });
        outputResult(entry, flags, `Registered device "${entry.id}" -> ${entry.projects_root}`);
        return;
      }
      throw new Error('Usage: device <list|add>');
    }

    case 'project': {
      if (sub === 'new') {
        const slug = positionals[2] || flags.slug;
        const res = createProject(root, {
          slug,
          title: flags.title,
          summary: flags.summary,
          category: flags.category || 'software',
          ownership: flags.ownership || 'personal',
          status: flags.status || 'active',
          priority: flags.priority || 'P2',
          mini: Boolean(flags.mini),
          withSrs: Boolean(flags['with-srs']),
          createDir: Boolean(flags['create-dir']),
          noFolder: Boolean(flags['no-folder']),
          stack: asArray(flags.stack),
          tags: asArray(flags.tags),
          pricing: flags.pricing !== undefined ? Number(flags.pricing) : undefined,
          currency: flags.currency,
          billingModel: flags['billing-model'],
          paymentStatus: flags['payment-status'],
          targetDate: flags['target-date'],
          nextMilestone: flags['next-milestone'],
          repoUrl: flags['repo-url']
        });
        if (flags.rebuild !== false) rebuildVault(root);
        outputResult(res, flags, `Created project dossier: ${res.path}${res.docs.length ? ` (+ ${res.docs.length} docs)` : ''}${res.created_workspace_dir ? `\nEmpty folder created: ${res.created_workspace_dir}` : ''}`);
        return;
      }
      if (sub === 'register') {
        const slug = positionals[2];
        if (!slug || !flags.path) throw new Error('Usage: project register <slug> --path <dir>');
        const res = registerProject(root, slug, flags.path, {
          title: flags.title,
          summary: flags.summary,
          category: flags.category,
          ownership: flags.ownership,
          status: flags.status,
          priority: flags.priority,
          mini: Boolean(flags.mini)
        });
        if (flags.rebuild !== false) rebuildVault(root);
        outputResult(res, flags, `Registered ${res.slug} -> ${res.linked_path} (dossier: ${res.path})`);
        return;
      }
      if (sub === 'link') {
        const slug = positionals[2];
        const target = positionals[3] || flags.path;
        if (!slug || !target) throw new Error('Usage: project link <slug> <path>');
        const res = setDeviceProjectOverride(root, slug, path.resolve(target));
        outputResult(res, flags, `Linked ${slug} on device "${res.id}" -> ${path.resolve(target)}`);
        return;
      }
      if (sub === 'discover') {
        if (!flags.from) throw new Error('Usage: project discover --from <dir>');
        const res = discoverProjects(root, flags.from);
        outputResult(res, flags, `Discovered ${res.count} folder(s) -> ${res.report_path}`);
        return;
      }
      if (sub === 'import') {
        const res = importFromDiscovery(root, { apply: Boolean(flags.apply) });
        if (flags.apply && flags.rebuild !== false) rebuildVault(root);
        outputResult(res, flags, res.dry_run ? `Dry run: would import ${res.would_import} project(s). Pass --apply to create dossiers.` : `Imported ${res.imported_count} project dossier(s).`);
        return;
      }
      if (sub === 'scan') {
        const res = await scanProjects(root, { workspace: flags.workspace });
        if (flags.rebuild !== false) rebuildVault(root);
        outputResult(res, flags, `Scanned ${res.workspace}: ${res.sync.present_count}/${res.sync.synced_count} registered present, ${res.unregistered.length} unregistered.`);
        return;
      }
      if (sub === 'sync') {
        const res = await syncProjects(root, positionals[2] || null);
        if (flags.rebuild !== false) rebuildVault(root);
        outputResult(res, flags, `Synced ${res.present_count}/${res.synced_count} project(s) -> ${res.activity_file}`);
        return;
      }
      if (sub === 'list' || !sub) {
        const res = listProjects(root, {
          category: flags.category,
          ownership: flags.ownership,
          priority: flags.priority,
          status: flags.status,
          stakeholder: flags.stakeholder
        });
        outputResult(res, flags, res.map((p) => `[${p.priority}] ${p.slug} (${p.category}/${p.ownership}/${p.status}) — ${p.summary}`).join('\n') || 'No matching projects.');
        return;
      }
      if (sub === 'brief') {
        const slug = positionals[2];
        if (!slug) throw new Error('Usage: project brief <slug>');
        const res = buildProjectBrief(root, slug, { includePrivate: Boolean(flags['include-private']) });
        outputResult(res, flags, res.markdown);
        return;
      }
      if (sub === 'todo') {
        const action = positionals[2];
        const slug = positionals[3];
        if (action === 'add') {
          const res = addTodo(root, slug, {
            title: flags.title,
            priority: flags.priority || 'P2',
            due: flags.due || null,
            assignee: flags.assignee || 'owner'
          });
          if (flags.rebuild !== false) rebuildVault(root);
          outputResult(res, flags, `Added todo to ${slug}.`);
          return;
        }
        if (action === 'done') {
          const todoId = positionals[4];
          const res = completeTodo(root, slug, todoId);
          if (flags.rebuild !== false) rebuildVault(root);
          outputResult(res, flags, `Marked todo ${todoId} done in ${slug}.`);
          return;
        }
        throw new Error('Usage: project todo <add|done> <slug> ...');
      }
      if (sub === 'appoint' && positionals[2] === 'add') {
        const slug = positionals[3];
        const res = addAppointment(root, slug, {
          title: flags.title,
          at: flags.at,
          with: flags.with,
          location: flags.location
        });
        if (flags.rebuild !== false) rebuildVault(root);
        outputResult(res, flags, `Added appointment to ${slug}.`);
        return;
      }
      if (sub === 'schedule') {
        const res = getSchedule(root, { days: flags.days !== undefined ? Number(flags.days) : 14 });
        outputResult(res, flags, res.map((ev) => `${ev.date} [${ev.kind}] ${ev.project}: ${ev.title}`).join('\n') || 'No upcoming schedule items.');
        return;
      }
      if (sub === 'relocate') {
        const slug = positionals[2];
        if (!slug) throw new Error('Usage: project relocate <slug> [--to dir] [--apply] [--undo]');
        const res = relocateProject(root, slug, { to: flags.to, apply: Boolean(flags.apply), undo: Boolean(flags.undo) });
        outputResult(res, flags, res.undone ? `Undid relocation for ${slug} -> ${res.restored_to}` : (res.dry_run ? `Dry run: ${res.from} -> ${res.to} (same_drive=${res.same_drive})` : `Relocated ${slug}: ${res.from} -> ${res.to}`));
        return;
      }
      throw new Error(`Unknown project subcommand: ${sub}`);
    }

    case 'rebuild': {
      const res = rebuildVault(root);
      outputResult(
        res,
        flags,
        `Brepo rebuild complete: ${res.nodes} nodes, ${res.links} links (${res.strongLinks} strong, ${res.lineageLinks} lineage, ${res.supersedesLinks} supersedes, ${res.weakLinks} weak). Lint: ${res.lintOk ? 'CLEAN' : `${res.errors.length} error(s)`}.`
      );
      return;
    }

    default:
      throw new Error(`Unknown command: ${cmd}. Run "node tools/brepo.js help".`);
  }
}

main().catch((err) => {
  if (process.argv.includes('--json')) {
    process.stdout.write(JSON.stringify({ ok: false, error: err.message }) + '\n');
  } else {
    console.error(`Error: ${err.message}`);
  }
  process.exit(1);
});
