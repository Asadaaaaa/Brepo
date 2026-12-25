#!/usr/bin/env node
/**
 * Zero-dependency stdio MCP (Model Context Protocol) server for Brepo v2.0 Knowledge Factory.
 * Speaks JSON-RPC 2.0 over newline-delimited stdin/stdout.
 *
 * Security flags:
 *   --vault <dir>       Path to Brepo vault root (default: repo root)
 *   --read-only         Disable all write tools, block index auto-build, force emit_signals=false
 *   --actor <id>        Bind actor ID (or env BREPO_MCP_ACTOR)
 *   --default-trust     Default trust for brepo_remember ('owner' or 'agent'; env BREPO_MCP_TRUST)
 *   --no-auto-build     Disable automatic BM25 search-index.json rebuild during search
 */

'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { SPEC_VERSION, loadPolicy, defaultOwnerActor, scanRecords } = require('./lib/model');
const { buildBootstrap } = require('./lib/bootstrap');
const { searchHybrid } = require('./lib/search');
const { rememberFact, forgetFact, writeNote } = require('./lib/personal');
const { captureSignal } = require('./lib/capture');
const { buildSleepPack } = require('./lib/curate');
const { queryFacts, querySkills, queryGuidance, queryWhy, queryGraph } = require('./lib/query');
const { rebuildVault } = require('./lib/rebuild');
const { listProjects, buildProjectBrief, getSchedule, createProject } = require('./lib/projects');

function parseCliFlags(argv) {
  const opts = {
    vault: path.join(__dirname, '..'),
    readOnly: false,
    actor: process.env.BREPO_MCP_ACTOR || null,
    defaultTrust: process.env.BREPO_MCP_TRUST || 'owner',
    noAutoBuild: false
  };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === '--vault' && argv[i + 1]) opts.vault = path.resolve(argv[++i]);
    else if (t === '--read-only') opts.readOnly = true;
    else if (t === '--actor' && argv[i + 1]) opts.actor = argv[++i];
    else if (t === '--default-trust' && argv[i + 1]) opts.defaultTrust = argv[++i];
    else if (t === '--no-auto-build') opts.noAutoBuild = true;
  }
  return opts;
}

const MUTATING_TOOLS = new Set(['brepo_remember', 'brepo_forget', 'brepo_note', 'brepo_capture_signal', 'brepo_project_new']);

const ALL_TOOLS = [
  {
    name: 'brepo_bootstrap',
    description: 'Load role- and token-budgeted context from the Brepo Knowledge Factory.',
    inputSchema: {
      type: 'object',
      properties: {
        profile: { type: 'string', description: 'personal | default | executor | curator' },
        max_tokens: { type: 'integer' },
        budget_chars: { type: 'integer' }
      }
    }
  },
  {
    name: 'brepo_search',
    description: 'Search Brepo using pure-JS BM25 (or BM25+Ollama RRF when hybrid=true) with strict privacy filtering.',
    inputSchema: {
      type: 'object',
      required: ['query'],
      properties: {
        query: { type: 'string' },
        hybrid: { type: 'boolean' },
        include_notes: { type: 'boolean', description: 'Default true' },
        include_sources: { type: 'boolean', description: 'Default false' },
        as_of: { type: 'string', description: 'YYYY-MM-DD' },
        limit: { type: 'integer' }
      }
    }
  },
  {
    name: 'brepo_remember',
    description: 'Atomically remember/supersede a trusted fact in Personal Mode (blocks trust: external).',
    inputSchema: {
      type: 'object',
      required: ['entity', 'predicate', 'value'],
      properties: {
        entity: { type: 'string' },
        predicate: { type: 'string' },
        value: { type: 'string' },
        trust: { type: 'string', enum: ['owner', 'agent', 'external'] },
        pinned: { type: 'boolean' },
        sensitivity: { type: 'string', enum: ['public', 'internal', 'private'] }
      }
    }
  },
  {
    name: 'brepo_forget',
    description: 'Non-destructively retract an active fact while preserving history.',
    inputSchema: {
      type: 'object',
      required: ['entity', 'predicate'],
      properties: {
        entity: { type: 'string' },
        predicate: { type: 'string' },
        reason: { type: 'string' }
      }
    }
  },
  {
    name: 'brepo_note',
    description: 'Create or update a non-authoritative narrative note in knowledge/notes/.',
    inputSchema: {
      type: 'object',
      required: ['title', 'body'],
      properties: {
        slug: { type: 'string' },
        title: { type: 'string' },
        kind: { type: 'string' },
        body: { type: 'string' },
        entities: { type: 'array', items: { type: 'string' } },
        tags: { type: 'array', items: { type: 'string' } }
      }
    }
  },
  {
    name: 'brepo_capture_signal',
    description: 'Emit an append-only Factory signal (gap, contradiction, friction, observation).',
    inputSchema: {
      type: 'object',
      required: ['summary'],
      properties: {
        kind: { type: 'string' },
        severity: { type: 'string' },
        target_namespace: { type: 'string' },
        summary: { type: 'string' },
        entities: { type: 'array', items: { type: 'string' } }
      }
    }
  },
  {
    name: 'brepo_query_facts',
    description: 'Query active or historical (--as-of) facts.',
    inputSchema: {
      type: 'object',
      properties: {
        entity: { type: 'string' },
        predicate: { type: 'string' },
        as_of: { type: 'string' },
        include_history: { type: 'boolean' }
      }
    }
  },
  {
    name: 'brepo_query_skills',
    description: 'Find active procedural skills by trigger or domain.',
    inputSchema: {
      type: 'object',
      properties: {
        trigger: { type: 'string' },
        domain: { type: 'string' }
      }
    }
  },
  {
    name: 'brepo_query_guidance',
    description: 'Query normative guidance rules scoped by role.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: { type: 'string' },
        priority: { type: 'string' }
      }
    }
  },
  {
    name: 'brepo_query_why',
    description: 'Trace full provenance lineage (Source -> Signal -> Proposal -> Review -> Receipt -> Record).',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        type: { type: 'string' },
        id: { type: 'string' }
      }
    }
  },
  {
    name: 'brepo_query_graph',
    description: 'Traverse multi-hop neighborhood or shortest path between nodes.',
    inputSchema: {
      type: 'object',
      required: ['node'],
      properties: {
        node: { type: 'string' },
        depth: { type: 'integer' },
        to: { type: 'string' },
        as_of: { type: 'string' }
      }
    }
  },
  {
    name: 'brepo_sleep_pack',
    description: 'Generate a prompt-injection-hardened Sleep-Time curation packet (<untrusted_source_data>).',
    inputSchema: {
      type: 'object',
      properties: {
        emit_signals: { type: 'boolean' }
      }
    }
  },
  {
    name: 'brepo_project_list',
    description: 'List standardized project dossiers across all disciplines (software, team-lead, content, video, design, academic, business).',
    inputSchema: {
      type: 'object',
      properties: {
        category: { type: 'string' },
        ownership: { type: 'string' },
        priority: { type: 'string' },
        status: { type: 'string' },
        stakeholder: { type: 'string' }
      }
    }
  },
  {
    name: 'brepo_project_brief',
    description: 'Load a compact (~500-800 token) brief for a single project without scanning workspace folders.',
    inputSchema: {
      type: 'object',
      required: ['slug'],
      properties: {
        slug: { type: 'string' },
        include_private: { type: 'boolean' }
      }
    }
  },
  {
    name: 'brepo_project_schedule',
    description: 'Get unified appointments, deadlines, and due todos across all projects.',
    inputSchema: {
      type: 'object',
      properties: {
        days: { type: 'integer' }
      }
    }
  },
  {
    name: 'brepo_project_new',
    description: 'Create a new zero-intrusion project dossier in knowledge/projects/<slug>/ (never writes inside projects/).',
    inputSchema: {
      type: 'object',
      required: ['slug', 'title', 'summary', 'category', 'ownership'],
      properties: {
        slug: { type: 'string' },
        title: { type: 'string' },
        summary: { type: 'string' },
        category: { type: 'string' },
        ownership: { type: 'string' },
        priority: { type: 'string' },
        status: { type: 'string' },
        mini: { type: 'boolean' }
      }
    }
  }
];

const RESOURCES = [
  { uri: 'brepo://dashboard', name: 'Brepo Dashboard Summary', mimeType: 'application/json' },
  { uri: 'brepo://bootstrap/personal', name: 'Personal Bootstrap Context', mimeType: 'text/markdown' },
  { uri: 'brepo://catalog', name: 'Knowledge Catalog', mimeType: 'text/markdown' },
  { uri: 'brepo://factory-queue', name: 'Factory Signal & Proposal Queue', mimeType: 'text/markdown' }
];

function readFileOrFallback(filePath, fallback) {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : fallback;
}

function createServerHandler(config) {
  const root = config.vault;
  const actor = config.actor || defaultOwnerActor(loadPolicy(root));

  function visibleTools() {
    return config.readOnly ? ALL_TOOLS.filter((t) => !MUTATING_TOOLS.has(t.name)) : ALL_TOOLS;
  }

  async function callTool(name, args = {}) {
    if (config.readOnly && MUTATING_TOOLS.has(name)) {
      throw new Error(`Tool "${name}" is disabled in --read-only mode.`);
    }

    switch (name) {
      case 'brepo_bootstrap':
        return buildBootstrap(root, {
          profile: args.profile,
          maxTokens: args.max_tokens,
          budgetChars: args.budget_chars
        });
      case 'brepo_search':
        return await searchHybrid(root, args.query || '', {
          hybrid: Boolean(args.hybrid),
          includeNotes: args.include_notes !== false,
          includeSources: Boolean(args.include_sources),
          asOf: args.as_of,
          limit: args.limit || 15,
          noAutoBuild: config.noAutoBuild || config.readOnly,
          readOnly: config.readOnly
        });
      case 'brepo_remember': {
        const res = rememberFact(root, {
          entity: args.entity,
          predicate: args.predicate,
          value: args.value,
          trust: args.trust || config.defaultTrust,
          pinned: Boolean(args.pinned),
          sensitivity: args.sensitivity || 'internal',
          actor
        });
        rebuildVault(root);
        return res;
      }
      case 'brepo_forget': {
        const res = forgetFact(root, {
          entity: args.entity,
          predicate: args.predicate,
          reason: args.reason,
          actor
        });
        rebuildVault(root);
        return res;
      }
      case 'brepo_note': {
        const res = writeNote(root, {
          slug: args.slug,
          title: args.title,
          kind: args.kind || 'memories',
          body: args.body,
          entities: args.entities || [],
          tags: args.tags || [],
          actor
        });
        rebuildVault(root);
        return res;
      }
      case 'brepo_capture_signal':
        return captureSignal(root, {
          emittedBy: actor,
          kind: args.kind || 'gap',
          severity: args.severity || 'medium',
          targetNamespace: args.target_namespace || 'facts',
          summary: args.summary,
          entities: args.entities || []
        });
      case 'brepo_query_facts':
        return queryFacts(root, {
          entity: args.entity,
          predicate: args.predicate,
          asOf: args.as_of,
          includeHistory: Boolean(args.include_history)
        });
      case 'brepo_query_skills':
        return querySkills(root, { trigger: args.trigger, domain: args.domain });
      case 'brepo_query_guidance':
        return queryGuidance(root, { scope: args.scope, priority: args.priority });
      case 'brepo_query_why':
        return queryWhy(root, args.type || null, args.id);
      case 'brepo_query_graph':
        return queryGraph(root, args.node, { depth: args.depth || 2, to: args.to, asOf: args.as_of });
      case 'brepo_sleep_pack':
        return buildSleepPack(root, {
          emitSignals: config.readOnly ? false : Boolean(args.emit_signals),
          emittedBy: actor
        });
      case 'brepo_project_list':
        return listProjects(root, {
          category: args.category,
          ownership: args.ownership,
          priority: args.priority,
          status: args.status,
          stakeholder: args.stakeholder
        });
      case 'brepo_project_brief':
        return buildProjectBrief(root, args.slug, { includePrivate: Boolean(args.include_private) });
      case 'brepo_project_schedule':
        return getSchedule(root, { days: args.days !== undefined ? Number(args.days) : 14 });
      case 'brepo_project_new': {
        const res = createProject(root, {
          slug: args.slug,
          title: args.title,
          summary: args.summary,
          category: args.category,
          ownership: args.ownership,
          priority: args.priority || 'P2',
          status: args.status || 'active',
          mini: Boolean(args.mini)
        });
        rebuildVault(root);
        return res;
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  function readResource(uri) {
    if (uri === 'brepo://dashboard') {
      const summary = {
        spec_version: SPEC_VERSION,
        read_only: config.readOnly,
        open_signals: scanRecords(root, 'factory/signals', 'signal').filter((s) => s.meta.status === 'open').length,
        pending_proposals: scanRecords(root, 'factory/proposals', 'proposal').filter((p) => p.meta.status !== 'published' && p.meta.status !== 'rejected').length
      };
      return { mimeType: 'application/json', text: JSON.stringify(summary, null, 2) };
    }
    if (uri === 'brepo://bootstrap/personal') {
      return { mimeType: 'text/markdown', text: buildBootstrap(root, { profile: 'personal' }).markdown };
    }
    if (uri === 'brepo://catalog') {
      return { mimeType: 'text/markdown', text: readFileOrFallback(path.join(root, '_generated/views/catalog.md'), 'Catalog not built yet. Run node build.js.') };
    }
    if (uri === 'brepo://factory-queue') {
      return { mimeType: 'text/markdown', text: readFileOrFallback(path.join(root, '_generated/views/factory-queue.md'), 'Queue not built yet. Run node build.js.') };
    }
    throw new Error(`Unknown resource URI: ${uri}`);
  }

  async function handleMessage(msg) {
    if (!msg || msg.jsonrpc !== '2.0') return null;
    const { id, method, params } = msg;

    if (method === 'notifications/initialized' || id === undefined) {
      return null;
    }

    try {
      if (method === 'initialize') {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {}, resources: {} },
            serverInfo: {
              name: 'brepo-knowledge-factory',
              version: SPEC_VERSION
            }
          }
        };
      }
      if (method === 'tools/list') {
        return { jsonrpc: '2.0', id, result: { tools: visibleTools() } };
      }
      if (method === 'tools/call') {
        const res = await callTool(params?.name, params?.arguments || {});
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(res, null, 2) }]
          }
        };
      }
      if (method === 'resources/list') {
        return { jsonrpc: '2.0', id, result: { resources: RESOURCES } };
      }
      if (method === 'resources/read') {
        const r = readResource(params?.uri);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [{ uri: params.uri, mimeType: r.mimeType, text: r.text }]
          }
        };
      }
      if (method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} };
      }
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` }
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32000, message: err.message }
      };
    }
  }

  return { handleMessage, visibleTools, callTool, readResource };
}

if (require.main === module) {
  const config = parseCliFlags(process.argv.slice(2));
  const server = createServerHandler(config);
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (_) {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n');
      return;
    }
    const resp = await server.handleMessage(parsed);
    if (resp) process.stdout.write(JSON.stringify(resp) + '\n');
  });
}

module.exports = {
  ALL_TOOLS,
  MUTATING_TOOLS,
  RESOURCES,
  createServerHandler
};
