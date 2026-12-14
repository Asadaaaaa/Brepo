#!/usr/bin/env node
/**
 * Brepo Build Engine (Zero-dependency, Node & Bun compatible)
 * Scans content folders and compiles:
 *   1. brain-data.js  (window.BRAIN_DATA for file:// frontend)
 *   2. INDEX.md       (token-efficient map for AI agents)
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const CONTENT_DIRS = ['profile', 'projects', 'memories', 'agents', 'skills', 'rules', 'inbox'];
const ALLOWED_EXTS = new Set(['.md', '.json', '.html']);

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function walkDir(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDir(fullPath, results);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (ALLOWED_EXTS.has(ext)) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

function unquote(val) {
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseFrontmatter(raw) {
  const normalized = raw.replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { meta: {}, body: normalized };
  }

  const yamlBlock = match[1];
  const body = match[2];
  const meta = {};
  const lines = yamlBlock.split('\n');
  let currentListKey = null;

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const listItem = line.match(/^\s*-\s+(.+)$/);
    if (listItem && currentListKey) {
      if (!Array.isArray(meta[currentListKey])) meta[currentListKey] = [];
      meta[currentListKey].push(unquote(listItem[1]));
      continue;
    }

    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (kv) {
      const key = kv[1].trim();
      let val = kv[2].trim();
      // Strip inline comments outside quotes
      if (val && !val.startsWith('"') && !val.startsWith("'") && !val.startsWith('[')) {
        const commentIdx = val.indexOf(' #');
        if (commentIdx !== -1) val = val.slice(0, commentIdx).trim();
      }

      if (val === '') {
        currentListKey = key;
        meta[key] = [];
      } else if (val.startsWith('[') && val.endsWith(']')) {
        currentListKey = null;
        const inner = val.slice(1, -1).trim();
        meta[key] = inner
          ? inner.split(',').map((s) => unquote(s)).filter(Boolean)
          : [];
      } else {
        currentListKey = null;
        meta[key] = unquote(val);
      }
    }
  }

  return { meta, body };
}

function extractWikilinks(text) {
  const links = [];
  const regex = /\[\[([^\]]+)\]\]/g;
  let m;
  while ((m = regex.exec(text)) !== null) {
    const target = m[1].split('|')[0].trim();
    if (target) links.push(target);
  }
  return links;
}

function extractTitleFromHtml(raw, fallback) {
  const m = raw.match(/<title>([^<]+)<\/title>/i);
  return m ? m[1].trim() : fallback;
}

function extractTitleFromMd(body, fallback) {
  const m = body.match(/^#\s+(.+)$/m);
  return m ? m[1].trim() : fallback;
}

function build() {
  const nodes = [];

  for (const folder of CONTENT_DIRS) {
    const folderPath = path.join(ROOT, folder);
    const files = walkDir(folderPath).sort();

    for (const filePath of files) {
      const relPath = toPosix(path.relative(ROOT, filePath));
      const ext = path.extname(relPath).toLowerCase();
      const slug = path.basename(relPath, ext);
      const id = relPath.slice(0, -ext.length);
      const raw = fs.readFileSync(filePath, 'utf8');
      const stat = fs.statSync(filePath);
      const mtimeDate = stat.mtime.toISOString().slice(0, 10);

      let title = slug;
      let type = folder === 'skills' ? 'skill' : folder.replace(/s$/, '');
      if (folder === 'memories') type = 'memory';
      let tags = [];
      let links = [];
      let sensitivity = 'internal';
      let summary = '';
      let updated = mtimeDate;
      let content = '';

      if (ext === '.md') {
        const { meta, body } = parseFrontmatter(raw);
        title = meta.title || extractTitleFromMd(body, slug);
        type = meta.type || type;
        tags = Array.isArray(meta.tags) ? meta.tags : [];
        const fmLinks = Array.isArray(meta.links) ? meta.links : [];
        const inlineLinks = extractWikilinks(body);
        links = Array.from(new Set([...fmLinks, ...inlineLinks]));
        sensitivity = meta.sensitivity || sensitivity;
        summary = meta.summary || '';
        updated = meta.updated || mtimeDate;
        content = body.trim();
      } else if (ext === '.json') {
        content = raw;
        try {
          const parsed = JSON.parse(raw);
          if (parsed.title) title = parsed.title;
          if (parsed.summary) summary = parsed.summary;
          if (parsed.sensitivity) sensitivity = parsed.sensitivity;
          if (parsed.updated) updated = parsed.updated;
          if (Array.isArray(parsed.tags)) tags = parsed.tags;
          if (Array.isArray(parsed.links)) links = parsed.links;
        } catch (_) {
          summary = 'Invalid JSON file';
        }
        if (!summary) summary = `JSON data (${relPath})`;
      } else if (ext === '.html') {
        title = extractTitleFromHtml(raw, slug);
        summary = `Interactive HTML note (${relPath})`;
        content = '';
      }

      nodes.push({
        id,
        slug,
        path: relPath,
        folder,
        ext,
        title,
        type,
        tags,
        links,
        sensitivity,
        summary,
        updated,
        content,
        raw
      });
    }
  }

  // Build lookup maps for link resolution
  const byId = new Map();
  const byPath = new Map();
  const bySlug = new Map();
  for (const node of nodes) {
    byId.set(node.id.toLowerCase(), node);
    byPath.set(node.path.toLowerCase(), node);
    if (!bySlug.has(node.slug.toLowerCase())) {
      bySlug.set(node.slug.toLowerCase(), node);
    }
  }

  const edgeSet = new Set();
  const edges = [];

  function addEdge(sourceId, targetId, strength, sharedTags = []) {
    if (sourceId === targetId) return;
    const key = [sourceId, targetId].sort().join('::') + '::' + strength;
    if (edgeSet.has(key)) return;
    edgeSet.add(key);
    const edge = { source: sourceId, target: targetId, strength };
    if (sharedTags.length) edge.sharedTags = sharedTags;
    edges.push(edge);
  }

  // Strong links
  const strongPairs = new Set();
  for (const node of nodes) {
    for (const ref of node.links) {
      const clean = ref.replace(/^\//, '').toLowerCase();
      const target = byId.get(clean) || byPath.get(clean) || bySlug.get(clean);
      if (target && target.id !== node.id) {
        addEdge(node.id, target.id, 'strong');
        strongPairs.add([node.id, target.id].sort().join('::'));
      }
    }
  }

  // Weak links (shared tags, when not already strongly linked)
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const pairKey = [a.id, b.id].sort().join('::');
      if (strongPairs.has(pairKey)) continue;
      if (!a.tags.length || !b.tags.length) continue;
      const bTags = new Set(b.tags.map((t) => t.toLowerCase()));
      const shared = a.tags.filter((t) => bTags.has(t.toLowerCase()));
      if (shared.length > 0) {
        addEdge(a.id, b.id, 'weak', shared);
      }
    }
  }

  const byFolder = {};
  for (const dir of CONTENT_DIRS) byFolder[dir] = 0;
  for (const node of nodes) {
    byFolder[node.folder] = (byFolder[node.folder] || 0) + 1;
  }

  const brainData = {
    generatedAt: new Date().toISOString(),
    stats: {
      totalNodes: nodes.length,
      totalLinks: edges.length,
      strongLinks: edges.filter((e) => e.strength === 'strong').length,
      weakLinks: edges.filter((e) => e.strength === 'weak').length,
      byFolder
    },
    nodes,
    links: edges
  };

  // Escape </script> to prevent breaking inline script tags
  const jsonPayload = JSON.stringify(brainData, null, 2).replace(/<\/script>/gi, '<\\/script>');
  const jsOut = `// Auto-generated by build.js — do not edit manually\nwindow.BRAIN_DATA = ${jsonPayload};\n`;
  fs.writeFileSync(path.join(ROOT, 'brain-data.js'), jsOut, 'utf8');

  // Generate INDEX.md
  const lines = [
    '# INDEX.md — Brepo Knowledge Map',
    '',
    `> Auto-generated by \`build.js\` on ${brainData.generatedAt.slice(0, 10)}. Nodes: **${nodes.length}** | Links: **${edges.length}** (${brainData.stats.strongLinks} strong, ${brainData.stats.weakLinks} weak).`,
    ''
  ];

  for (const folder of CONTENT_DIRS) {
    const group = nodes.filter((n) => n.folder === folder);
    if (!group.length) continue;
    lines.push(`## ${folder}/ (${group.length})`);
    lines.push('');
    lines.push('| Path | Title | Tags | Sensitivity | Summary |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const n of group) {
      const tagsStr = n.tags.length ? n.tags.join(', ') : '-';
      const sumStr = (n.summary || '-').replace(/\|/g, '\\|');
      lines.push(`| \`${n.path}\` | ${n.title} | ${tagsStr} | ${n.sensitivity} | ${sumStr} |`);
    }
    lines.push('');
  }

  fs.writeFileSync(path.join(ROOT, 'INDEX.md'), lines.join('\n'), 'utf8');
  console.log(`Brepo build complete: ${nodes.length} nodes, ${edges.length} links (${brainData.stats.strongLinks} strong, ${brainData.stats.weakLinks} weak).`);
}

build();
