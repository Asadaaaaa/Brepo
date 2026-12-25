'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { splitFrontmatter, formatMarkdown } = require('./yaml-io');
const { withWriteLock } = require('./locking');
const { slugify, normalizeText } = require('./hash');
const { HEAVY_SKIP_DIRS } = require('./gitignore-template');
const {
  today,
  utcNowIso,
  atomicWriteText,
  loadPrivacyPolicy,
  effectiveProjectPrivacy,
  saveEntity,
  loadEntities
} = require('./model');
const {
  detectCurrentDevice,
  setDeviceProjectOverride,
  resolveProjectFolder
} = require('./devices');

const CATEGORY_DOCS = {
  software: {
    mini: [],
    standard: ['plan.md']
  },
  business: ['business-plan.md', 'plan.md'],
  'team-lead': ['team-roster.md', 'meeting-notes.md'],
  content: ['content-plan.md', 'scripts.md'],
  video: ['storyboard.md', 'edit-notes.md'],
  design: ['design-brief.md'],
  academic: ['outline.md', 'literature-notes.md', 'advisor-log.md'],
  archive: [],
  scratch: [],
  other: ['notes.md']
};

const DOC_TEMPLATES = {
  'plan.md': (t) => `# ${t} — Plan\n\n## Goals\n- \n\n## Milestones\n- \n`,
  'srs.md': (t) => `# ${t} — Software Requirements (SRS)\n\n## Scope\n\n## Functional Requirements\n- \n\n## Non-Functional Requirements\n- \n`,
  'business-plan.md': (t) => `# ${t} — Business Plan\n\n## Problem & Value Proposition\n\n## Target Market\n\n## Pricing & Revenue Model\n\n## Go-To-Market\n`,
  'team-roster.md': (t) => `# ${t} — Team Roster\n\n| Name | Role | Focus |\n| --- | --- | --- |\n`,
  'meeting-notes.md': (t) => `# ${t} — Meeting Notes\n\n## ${today()}\n- Attendees:\n- Decisions:\n- Action items:\n`,
  'content-plan.md': (t) => `# ${t} — Content Plan\n\n## Pillars & Audience\n\n## Publishing Schedule\n| Title | Platform | Status | Publish Date |\n| --- | --- | --- | --- |\n`,
  'scripts.md': (t) => `# ${t} — Scripts\n\n## Draft 1\n`,
  'storyboard.md': (t) => `# ${t} — Storyboard\n\n| Scene | Visual | Audio / VO | Duration |\n| --- | --- | --- | --- |\n`,
  'edit-notes.md': (t) => `# ${t} — Edit Notes\n\n## Cuts, Music & Color\n- \n`,
  'design-brief.md': (t) => `# ${t} — Design Brief\n\n## Objective\n\n## Brand / Style Direction\n\n## Deliverables\n- \n`,
  'outline.md': (t) => `# ${t} — Academic Outline\n\n## Bab 1 — Pendahuluan\n## Bab 2 — Tinjauan Pustaka\n## Bab 3 — Metodologi\n## Bab 4 — Hasil & Pembahasan\n## Bab 5 — Kesimpulan\n`,
  'literature-notes.md': (t) => `# ${t} — Literature Notes\n\n| Author / Year | Title | Key Takeaway | Citation Key |\n| --- | --- | --- | --- |\n`,
  'advisor-log.md': (t) => `# ${t} — Advisor Log\n\n## ${today()}\n- Discussion:\n- Revisions required:\n`,
  'notes.md': (t) => `# ${t} — Notes\n\n`
};

const FORMAT_BY_EXT = {
  '.js': 'code', '.ts': 'code', '.jsx': 'code', '.tsx': 'code', '.mjs': 'code', '.cjs': 'code',
  '.py': 'code', '.go': 'code', '.rs': 'code', '.java': 'code', '.kt': 'code', '.dart': 'code',
  '.cs': 'code', '.php': 'code', '.rb': 'code', '.c': 'code', '.cpp': 'code', '.sql': 'code',
  '.html': 'code', '.css': 'code', '.lua': 'code',
  '.mp4': 'video', '.mov': 'video', '.mkv': 'video', '.avi': 'video', '.prproj': 'video', '.aep': 'video',
  '.mp3': 'audio', '.wav': 'audio', '.flac': 'audio', '.m4a': 'audio',
  '.psd': 'design', '.ai': 'design', '.fig': 'design', '.sketch': 'design', '.blend': 'design', '.svg': 'design',
  '.tex': 'latex', '.bib': 'latex',
  '.pdf': 'office', '.docx': 'office', '.doc': 'office', '.xlsx': 'office', '.pptx': 'office',
  '.md': 'markdown'
};

function sanitizeRemoteUrl(url) {
  if (!url) return null;
  return String(url).trim().replace(/(https?:\/\/)[^/@\s]+@/i, '$1[REDACTED]@');
}

function readOnlyGit(dirPath, args) {
  try {
    return execFileSync('git', ['-C', dirPath, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }
    }).trim();
  } catch (_) {
    return null;
  }
}

function detectStackFromDir(dirPath) {
  const stack = new Set();
  const has = (name) => fs.existsSync(path.join(dirPath, name));
  if (has('package.json')) {
    stack.add('Node.js');
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dirPath, 'package.json'), 'utf8'));
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      if (deps.typescript) stack.add('TypeScript');
      if (deps.react) stack.add('React');
      if (deps.next) stack.add('Next.js');
      if (deps.vue) stack.add('Vue');
      if (deps.express) stack.add('Express');
      if (deps.tailwindcss) stack.add('Tailwind');
    } catch (_) {}
  }
  if (has('bun.lock') || has('bun.lockb') || has('bunfig.toml')) stack.add('Bun');
  if (has('pyproject.toml') || has('requirements.txt')) stack.add('Python');
  if (has('go.mod')) stack.add('Go');
  if (has('Cargo.toml')) stack.add('Rust');
  if (has('pubspec.yaml')) stack.add('Flutter/Dart');
  if (has('pom.xml') || has('build.gradle') || has('build.gradle.kts')) stack.add('Java/Kotlin');
  if (has('composer.json')) stack.add('PHP');
  if (has('Gemfile')) stack.add('Ruby');
  try {
    const entries = fs.readdirSync(dirPath);
    if (entries.some((e) => e.endsWith('.csproj') || e.endsWith('.sln'))) stack.add('.NET');
    if (entries.some((e) => e.endsWith('.tex'))) stack.add('LaTeX');
  } catch (_) {}
  return Array.from(stack);
}

/**
 * Strictly READ-ONLY inspection of a project workspace folder.
 * Never writes a single file inside dirPath (GIT_OPTIONAL_LOCKS=0 for git).
 */
function inspectWorkspace(dirPath, opts = {}) {
  const privacyMode = opts.privacyMode || 'standard';
  const prevSnap = opts.prevSnapshot || null;
  const maxDepth = opts.maxDepth ?? 4;
  const maxEntries = opts.maxEntries ?? 20000;
  const timeoutMs = opts.timeoutMs ?? 3000;

  if (!dirPath || !fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
    return { exists: false, source: 'none', last_activity: null, synced_at: utcNowIso() };
  }

  const isGit = fs.existsSync(path.join(dirPath, '.git'));
  const stack = detectStackFromDir(dirPath);

  if (isGit) {
    const headSha = readOnlyGit(dirPath, ['rev-parse', '--short', 'HEAD']);
    const branch = readOnlyGit(dirPath, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown';
    const remoteRaw = readOnlyGit(dirPath, ['remote', 'get-url', 'origin']);
    const dirtyOut = readOnlyGit(dirPath, ['status', '--porcelain']);
    const dirtyFiles = dirtyOut ? dirtyOut.split('\n').filter(Boolean).length : 0;

    // Incremental fast-path when HEAD and dirty count match cached snapshot
    if (prevSnap && prevSnap.is_git && prevSnap.head_sha === headSha && prevSnap.dirty_files === dirtyFiles && prevSnap.privacy_mode === privacyMode) {
      return { ...prevSnap, exists: true, synced_at: utcNowIso() };
    }

    const totalCommitsStr = readOnlyGit(dirPath, ['rev-list', '--count', 'HEAD']);
    const totalCommits = totalCommitsStr ? Number(totalCommitsStr) : 0;
    const authorEmail = readOnlyGit(dirPath, ['config', 'user.email']) || opts.globalEmail || '';
    const myCommitsStr = authorEmail ? readOnlyGit(dirPath, ['rev-list', '--count', `--author=${authorEmail}`, 'HEAD']) : null;
    const myCommits = myCommitsStr ? Number(myCommitsStr) : null;

    const logFmt = readOnlyGit(dirPath, ['log', '-n', '8', '--pretty=format:%h|%cs|%s']);
    const parsedCommits = logFmt
      ? logFmt.split('\n').filter(Boolean).map((line) => {
          const [sha, date, ...rest] = line.split('|');
          return { sha, date, message: rest.join('|') };
        })
      : [];

    const lastDate = parsedCommits[0] ? parsedCommits[0].date : null;
    const snap = {
      exists: true,
      source: 'git',
      is_git: true,
      privacy_mode: privacyMode,
      branch,
      head_sha: headSha,
      remote_url: sanitizeRemoteUrl(remoteRaw),
      total_commits: totalCommits,
      my_commits: myCommits,
      dirty_files: dirtyFiles,
      detected_stack: stack,
      last_activity: lastDate,
      synced_at: utcNowIso()
    };

    // Enforce flexible privacy_mode: minimal omits commit messages & filenames!
    if (privacyMode !== 'minimal') {
      snap.last_commit_msg = parsedCommits[0] ? parsedCommits[0].message : null;
      snap.recent_commits = parsedCommits;
    }

    return snap;
  }

  // Non-Git bounded read-only file activity scan
  const startMs = Date.now();
  let fileCount = 0;
  let seen = 0;
  let maxMtimeMs = 0;
  let truncated = false;
  const formats = new Set();
  const recent = [];

  function walk(curr, depth) {
    if (depth > maxDepth || seen >= maxEntries || Date.now() - startMs > timeoutMs) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = fs.readdirSync(curr, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const ent of entries) {
      if (seen >= maxEntries || Date.now() - startMs > timeoutMs) {
        truncated = true;
        return;
      }
      seen++;
      if (ent.isDirectory()) {
        if (HEAVY_SKIP_DIRS.has(ent.name)) continue;
        walk(path.join(curr, ent.name), depth + 1);
      } else if (ent.isFile()) {
        fileCount++;
        const ext = path.extname(ent.name).toLowerCase();
        if (FORMAT_BY_EXT[ext]) formats.add(FORMAT_BY_EXT[ext]);
        try {
          const st = fs.statSync(path.join(curr, ent.name));
          if (st.mtimeMs > maxMtimeMs) maxMtimeMs = st.mtimeMs;
          recent.push({
            rel: path.relative(dirPath, path.join(curr, ent.name)).split(path.sep).join('/'),
            mtimeMs: st.mtimeMs,
            date: st.mtime.toISOString().slice(0, 10)
          });
        } catch (_) {}
      }
    }
  }

  walk(dirPath, 0);
  recent.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const lastActivity = maxMtimeMs > 0 ? new Date(maxMtimeMs).toISOString().slice(0, 10) : null;

  const snap = {
    exists: true,
    source: 'files',
    is_git: false,
    privacy_mode: privacyMode,
    file_count: fileCount,
    truncated,
    detected_formats: Array.from(formats).sort(),
    detected_stack: stack,
    max_mtime_ms: maxMtimeMs,
    last_activity: lastActivity,
    synced_at: utcNowIso()
  };

  if (privacyMode !== 'minimal') {
    snap.recent_files = recent.slice(0, 5).map((r) => ({ path: r.rel, date: r.date }));
  }
  return snap;
}

function projectDossierPath(root, slug) {
  return path.join(root, 'knowledge', 'projects', slugify(slug), 'project.md');
}

function loadRawProjects(root) {
  const base = path.join(root, 'knowledge', 'projects');
  if (!fs.existsSync(base)) return [];
  const entries = fs.readdirSync(base, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  const out = [];
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    const fp = path.join(base, ent.name, 'project.md');
    if (!fs.existsSync(fp)) continue;
    const raw = fs.readFileSync(fp, 'utf8');
    const { meta, body } = splitFrontmatter(raw);
    const docsDir = path.join(base, ent.name, 'docs');
    const docs = fs.existsSync(docsDir)
      ? fs.readdirSync(docsDir).filter((n) => n.endsWith('.md')).sort().map((n) => `knowledge/projects/${ent.name}/docs/${n}`)
      : [];
    out.push({
      slug: meta.slug || ent.name,
      relPath: `knowledge/projects/${ent.name}/project.md`,
      fullPath: fp,
      meta,
      body: body.trim(),
      docs,
      raw
    });
  }
  return out;
}

function loadActivityFiles(root) {
  const actDir = path.join(root, 'factory', 'activity');
  if (!fs.existsSync(actDir)) return {};
  const perDevice = {};
  for (const name of fs.readdirSync(actDir).sort()) {
    if (!name.endsWith('.json')) continue;
    const deviceId = name.slice(0, -5);
    try {
      perDevice[deviceId] = JSON.parse(fs.readFileSync(path.join(actDir, name), 'utf8'));
    } catch (_) {}
  }
  return perDevice;
}

function mergeActivityForProject(slug, perDevice) {
  const heldOn = [];
  let latest = null;
  let latestDevice = null;

  for (const [devId, data] of Object.entries(perDevice)) {
    const snap = data && data.projects && data.projects[slug];
    if (!snap) continue;
    if (snap.exists) heldOn.push(devId);
    if (snap.exists && (!latest || String(snap.synced_at || '') > String(latest.synced_at || ''))) {
      latest = snap;
      latestDevice = devId;
    }
  }

  return {
    held_on: heldOn,
    latest_device: latestDevice,
    snapshot: latest
  };
}

function listProjects(root, filters = {}) {
  const privacy = loadPrivacyPolicy(root);
  const device = detectCurrentDevice(root);
  const perDevice = loadActivityFiles(root);
  const raw = loadRawProjects(root);

  return raw
    .map((p) => {
      const eff = effectiveProjectPrivacy(privacy, p.meta);
      const merged = mergeActivityForProject(p.slug, perDevice);
      const localDir = resolveProjectFolder(root, p.meta, device);
      const todos = Array.isArray(p.meta.todos) ? p.meta.todos : [];
      const doneTodos = todos.filter((t) => t.status === 'done').length;
      const openTodos = todos.length - doneTodos;
      const stakeholders = Array.isArray(p.meta.stakeholders) ? p.meta.stakeholders : [];

      return {
        ...p.meta,
        slug: p.slug,
        relPath: p.relPath,
        body: p.body,
        docs: p.docs,
        effective_privacy: eff,
        commercial: eff.commercial === 'omit' ? null : (p.meta.commercial || null),
        held_on: merged.held_on,
        latest_device: merged.latest_device,
        activity: merged.snapshot,
        present_locally: Boolean(localDir && fs.existsSync(localDir)),
        local_resolved_path: localDir,
        todo_stats: { total: todos.length, done: doneTodos, open: openTodos },
        stakeholder_names: stakeholders.map((s) => s.name).filter(Boolean)
      };
    })
    .filter((p) => {
      if (filters.category && p.category !== filters.category) return false;
      if (filters.ownership && p.ownership !== filters.ownership) return false;
      if (filters.priority && p.priority !== filters.priority) return false;
      if (filters.status && p.status !== filters.status) return false;
      if (filters.stakeholder) {
        const needle = normalizeText(filters.stakeholder);
        if (!p.stakeholder_names.some((n) => normalizeText(n).includes(needle))) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const pOrder = { P0: 0, P1: 1, P2: 2, P3: 3 };
      const pa = pOrder[a.priority] ?? 9;
      const pb = pOrder[b.priority] ?? 9;
      if (pa !== pb) return pa - pb;
      return String(a.title || a.slug).localeCompare(String(b.title || b.slug));
    });
}

function createProject(root, opts = {}) {
  return withWriteLock(root, () => {
    const slug = slugify(opts.slug || opts.title || 'project');
    const title = String(opts.title || slug).trim();
    const summary = String(opts.summary || '').trim();
    if (!summary) {
      throw new Error('Project summary is required (--summary "...").');
    }
    const category = String(opts.category || 'software').toLowerCase();
    const ownership = String(opts.ownership || 'personal').toLowerCase();
    const status = String(opts.status || 'active').toLowerCase();
    const priority = String(opts.priority || 'P2').toUpperCase();
    const mini = Boolean(opts.mini || category === 'scratch' || category === 'archive');

    const privacy = loadPrivacyPolicy(root);
    const eff = effectiveProjectPrivacy(privacy, { slug, ownership, privacy_mode: opts.privacyMode });

    const dir = path.join(root, 'knowledge', 'projects', slug);
    const fp = path.join(dir, 'project.md');
    if (fs.existsSync(fp) && !opts.overwrite) {
      throw new Error(`Project dossier already exists: knowledge/projects/${slug}/project.md`);
    }

    const meta = {
      type: 'project',
      id: `proj-${slug}`,
      slug,
      title,
      summary,
      category,
      ownership,
      status,
      priority,
      sensitivity: opts.sensitivity || (ownership === 'client' ? 'private' : 'internal'),
      folder: opts.noFolder ? null : (opts.folder || slug),
      external_links: {
        repo: opts.repoUrl || null,
        docs: opts.docsUrl || null,
        design: opts.designUrl || null,
        board: opts.boardUrl || null
      },
      tools_stack: Array.isArray(opts.stack) ? opts.stack : [],
      tags: Array.isArray(opts.tags) && opts.tags.length ? opts.tags : ['project', category, ownership],
      stakeholders: Array.isArray(opts.stakeholders) ? opts.stakeholders : [],
      schedule: {
        start_date: opts.startDate || today(),
        target_date: opts.targetDate || null,
        next_milestone: opts.nextMilestone || null
      },
      appointments: Array.isArray(opts.appointments) ? opts.appointments : [],
      todos: Array.isArray(opts.todos) ? opts.todos : [],
      artifacts: Array.isArray(opts.artifacts) ? opts.artifacts : [],
      privacy_mode: eff.privacy_mode,
      updated: today()
    };

    if (eff.commercial !== 'omit') {
      meta.commercial = {
        pricing: opts.pricing !== undefined && opts.pricing !== null ? Number(opts.pricing) : null,
        currency: opts.currency || 'IDR',
        billing_model: opts.billingModel || 'n-a',
        payment_status: opts.paymentStatus || 'n-a'
      };
    }

    const body = opts.body || `# ${title}\n\n${summary}\n`;
    atomicWriteText(fp, formatMarkdown(meta, body));

    // Adaptive docs (mini/experiment/scratch/archive get NO empty bloat docs)
    const createdDocs = [];
    if (!mini) {
      const catSpec = CATEGORY_DOCS[category];
      const docList = Array.isArray(catSpec) ? catSpec : (catSpec && catSpec.standard) || [];
      const extraDocs = opts.withSrs && !docList.includes('srs.md') ? [...docList, 'srs.md'] : docList;
      for (const docName of extraDocs) {
        const docPath = path.join(dir, 'docs', docName);
        if (!fs.existsSync(docPath)) {
          const tmpl = DOC_TEMPLATES[docName] || ((t) => `# ${t} — ${docName}\n`);
          atomicWriteText(docPath, tmpl(title));
          createdDocs.push(`knowledge/projects/${slug}/docs/${docName}`);
        }
      }
    }

    // Create entity file for conflict-free multi-device linking
    saveEntity(root, {
      id: slug,
      kind: 'project',
      display_name: title,
      summary,
      aliases: [],
      status: status === 'archived' ? 'archived' : 'active',
      pinned: priority === 'P0'
    });

    // Optional: create an EMPTY folder under projects/<slug>/ — ZERO Brepo files inside!
    let createdWorkspaceDir = null;
    if (opts.createDir && meta.folder) {
      const dev = detectCurrentDevice(root);
      const wsPath = resolveProjectFolder(root, meta, dev);
      if (wsPath && !fs.existsSync(wsPath)) {
        fs.mkdirSync(wsPath, { recursive: true });
        createdWorkspaceDir = wsPath;
      }
    }

    return {
      slug,
      path: `knowledge/projects/${slug}/project.md`,
      docs: createdDocs,
      created_workspace_dir: createdWorkspaceDir,
      meta
    };
  });
}

async function runWithConcurrency(items, limit, fn) {
  const results = [];
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await fn(items[current]);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function syncProjects(root, targetSlug = null) {
  const device = detectCurrentDevice(root);
  const privacy = loadPrivacyPolicy(root);
  const projects = loadRawProjects(root).filter((p) => !targetSlug || p.slug === slugify(targetSlug));
  const actFile = path.join(root, 'factory', 'activity', `${device.id}.json`);
  const prevData = fs.existsSync(actFile) ? JSON.parse(fs.readFileSync(actFile, 'utf8')) : { device_id: device.id, projects: {} };
  const globalEmail = readOnlyGit(root, ['config', 'user.email']) || '';

  const synced = await runWithConcurrency(projects, 4, async (p) => {
    const eff = effectiveProjectPrivacy(privacy, p.meta);
    const localDir = resolveProjectFolder(root, p.meta, device);
    const prevSnap = prevData.projects && prevData.projects[p.slug];
    const snap = inspectWorkspace(localDir, {
      privacyMode: eff.privacy_mode,
      prevSnapshot: prevSnap,
      globalEmail
    });
    return { slug: p.slug, snap };
  });

  const nextProjects = { ...(prevData.projects || {}) };
  for (const item of synced) {
    nextProjects[item.slug] = item.snap;
  }

  const payload = {
    device_id: device.id,
    hostname: device.hostname,
    updated_at: utcNowIso(),
    projects: nextProjects
  };
  atomicWriteText(actFile, JSON.stringify(payload, null, 2) + '\n');

  return {
    device_id: device.id,
    activity_file: `factory/activity/${device.id}.json`,
    synced_count: synced.length,
    present_count: synced.filter((s) => s.snap.exists).length,
    results: synced
  };
}

function classifyDiscoveredFolder(folderName, snap) {
  const lower = folderName.toLowerCase();
  if (lower.startsWith('#archive') || lower === 'archive' || lower === 'archives') return { category: 'archive', ownership: 'personal' };
  if (lower.startsWith('#test') || lower === 'new folder' || lower === 'testbranch' || lower === 'tmp') return { category: 'scratch', ownership: 'personal' };
  if (lower === 'mybrepo' || lower === 'brepo') return { category: 'software', ownership: 'personal' };
  if (snap.detected_formats && snap.detected_formats.includes('video')) return { category: 'video', ownership: 'personal' };
  if (snap.detected_formats && snap.detected_formats.includes('latex')) return { category: 'academic', ownership: 'academic' };
  if (snap.detected_formats && snap.detected_formats.includes('design') && !snap.is_git) return { category: 'design', ownership: 'personal' };
  if (snap.is_git || (snap.detected_stack && snap.detected_stack.length)) return { category: 'software', ownership: 'personal' };
  return { category: 'other', ownership: 'personal' };
}

function discoverProjects(root, fromDir) {
  const absFrom = path.resolve(fromDir);
  if (!fs.existsSync(absFrom)) throw new Error(`Directory not found: ${absFrom}`);

  const existingDossiers = new Map(loadRawProjects(root).map((p) => [p.slug, p]));
  const legacyProjDir = path.join(root, 'projects');
  const legacyNotes = new Map();
  if (fs.existsSync(legacyProjDir)) {
    for (const f of fs.readdirSync(legacyProjDir)) {
      if (f.endsWith('.md')) {
        const s = slugify(path.basename(f, '.md'));
        legacyNotes.set(s, f);
      }
    }
  }

  const dirs = fs.readdirSync(absFrom, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));

  const items = [];
  for (const d of dirs) {
    const full = path.join(absFrom, d.name);
    const snap = inspectWorkspace(full, { privacyMode: 'minimal', maxDepth: 2, maxEntries: 3000, timeoutMs: 1200 });
    const slug = slugify(d.name);
    const cls = classifyDiscoveredFolder(d.name, snap);
    const matchedDossier = existingDossiers.has(slug) ? `knowledge/projects/${slug}/project.md` : null;
    const matchedLegacy = legacyNotes.get(slug) || null;
    items.push({
      folder_name: d.name,
      slug,
      abs_path: full.split(path.sep).join('/'),
      is_git: Boolean(snap.is_git),
      branch: snap.branch || null,
      stack: snap.detected_stack || [],
      formats: snap.detected_formats || [],
      has_node_modules: fs.existsSync(path.join(full, 'node_modules')),
      last_activity: snap.last_activity,
      suggested_category: cls.category,
      suggested_ownership: cls.ownership,
      matched_dossier: matchedDossier,
      matched_legacy_note: matchedLegacy
    });
  }

  const reportRel = 'factory/discovery/report.md';
  const jsonRel = 'factory/discovery/report.json';
  const lines = [
    '# Project Discovery Report',
    '',
    `> Scanned read-only on ${today()} from \`${absFrom}\`. Folders found: **${items.length}** (Git: ${items.filter((i) => i.is_git).length}, non-Git: ${items.filter((i) => !i.is_git).length}).`,
    '',
    '| Folder | Slug | Git | Stack / Formats | Last Activity | Suggested | Dossier Match |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...items.map((i) => `| \`${i.folder_name}\` | \`${i.slug}\` | ${i.is_git ? 'yes' : 'no'} | ${[...i.stack, ...i.formats].slice(0, 3).join(', ') || '-'} | ${i.last_activity || '-'} | ${i.suggested_category}/${i.suggested_ownership} | ${i.matched_dossier || i.matched_legacy_note || 'new'} |`)
  ];
  atomicWriteText(path.join(root, reportRel), lines.join('\n') + '\n');
  atomicWriteText(path.join(root, jsonRel), JSON.stringify({ scanned_at: utcNowIso(), from: absFrom, items }, null, 2) + '\n');

  return { count: items.length, report_path: reportRel, json_path: jsonRel, items };
}

function importFromDiscovery(root, { apply = false } = {}) {
  const jsonPath = path.join(root, 'factory', 'discovery', 'report.json');
  if (!fs.existsSync(jsonPath)) {
    throw new Error('No discovery report found. Run `node tools/brepo.js project discover --from <dir>` first.');
  }
  const report = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const toImport = (report.items || []).filter((i) => !i.matched_dossier && i.suggested_category !== 'scratch');
  if (!apply) {
    return { dry_run: true, would_import: toImport.length, items: toImport.map((i) => i.slug) };
  }
  const created = [];
  for (const item of toImport) {
    const res = createProject(root, {
      slug: item.slug,
      title: item.folder_name,
      summary: `Discovered ${item.suggested_category} workspace (${item.is_git ? 'Git repository' : 'non-Git folder'}). Review and refine summary.`,
      category: item.suggested_category,
      ownership: item.suggested_ownership,
      status: item.suggested_category === 'archive' ? 'archived' : 'active',
      priority: 'P2',
      mini: item.suggested_category === 'archive' || item.suggested_category === 'software',
      folder: item.folder_name,
      stack: item.stack
    });
    setDeviceProjectOverride(root, item.slug, item.abs_path);
    created.push(res.path);
  }
  return { dry_run: false, imported_count: created.length, created };
}

function registerProject(root, slug, folderPath, opts = {}) {
  const abs = path.resolve(folderPath);
  if (!fs.existsSync(abs)) throw new Error(`Folder not found: ${abs}`);
  const snap = inspectWorkspace(abs, { privacyMode: 'minimal', maxDepth: 2, maxEntries: 2000 });
  const res = createProject(root, {
    slug,
    title: opts.title || path.basename(abs),
    summary: opts.summary || `Registered ${opts.category || 'software'} project at ${path.basename(abs)}.`,
    category: opts.category || (snap.is_git ? 'software' : 'other'),
    ownership: opts.ownership || 'personal',
    status: opts.status || 'active',
    priority: opts.priority || 'P2',
    mini: opts.mini,
    folder: path.basename(abs),
    stack: snap.detected_stack || []
  });
  setDeviceProjectOverride(root, res.slug, abs);
  return { ...res, linked_path: abs };
}

async function scanProjects(root, opts = {}) {
  const dev = detectCurrentDevice(root);
  const wsRoot = path.resolve(opts.workspace || (path.isAbsolute(dev.projects_root) ? dev.projects_root : path.join(root, dev.projects_root || 'projects')));
  const registered = new Set(loadRawProjects(root).map((p) => p.slug));
  const unregistered = [];

  if (fs.existsSync(wsRoot)) {
    for (const ent of fs.readdirSync(wsRoot, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      const slug = slugify(ent.name);
      if (!registered.has(slug)) {
        unregistered.push({ folder: ent.name, slug, path: path.join(wsRoot, ent.name) });
      }
    }
  }

  const syncRes = await syncProjects(root);
  return { workspace: wsRoot, unregistered, sync: syncRes };
}

function buildProjectBrief(root, slug, { includePrivate = false } = {}) {
  const proj = listProjects(root).find((p) => p.slug === slugify(slug));
  if (!proj) throw new Error(`Project not found: ${slug}`);

  const openTodos = (proj.todos || []).filter((t) => t.status !== 'done');
  const upcomingAppts = (proj.appointments || []).filter((a) => a.status === 'scheduled');
  const lines = [
    `# Project Brief: ${proj.title} (\`${proj.slug}\`)`,
    `Category: **${proj.category}** | Ownership: **${proj.ownership}** | Status: **${proj.status}** | Priority: **${proj.priority}**`,
    '',
    proj.summary || '',
    ''
  ];

  if (proj.schedule && (proj.schedule.target_date || proj.schedule.next_milestone)) {
    lines.push(`**Schedule:** target=${proj.schedule.target_date || '-'} | next=${proj.schedule.next_milestone || '-'}`);
  }
  if (proj.activity) {
    const a = proj.activity;
    if (a.is_git) {
      lines.push(`**Git (${proj.latest_device}):** branch=\`${a.branch}\`, commits=${a.total_commits ?? '?'}, dirty=${a.dirty_files ?? 0}, last=${a.last_activity || '-'}`);
    } else {
      lines.push(`**Workspace (${proj.latest_device}):** files=${a.file_count ?? '?'}, formats=${(a.detected_formats || []).join('/') || '-'}, last=${a.last_activity || '-'}`);
    }
  }
  if (proj.held_on && proj.held_on.length) {
    lines.push(`**Devices:** ${proj.held_on.join(', ')}`);
  }

  if (Array.isArray(proj.stakeholders) && proj.stakeholders.length) {
    lines.push('', '## Stakeholders');
    for (const s of proj.stakeholders) {
      lines.push(`- ${s.name} (${s.role})`);
    }
  }

  if (openTodos.length) {
    lines.push('', `## Open Todos (${openTodos.length})`);
    for (const t of openTodos.slice(0, 8)) {
      lines.push(`- [${t.priority || 'P2'}] \`${t.id}\` ${t.title}${t.due ? ` (due ${t.due})` : ''}`);
    }
  }

  if (upcomingAppts.length) {
    lines.push('', '## Upcoming Appointments');
    for (const a of upcomingAppts.slice(0, 5)) {
      lines.push(`- ${a.at}: ${a.title}${a.with ? ` with ${a.with}` : ''}`);
    }
  }

  if (includePrivate && proj.commercial && proj.commercial.pricing !== null) {
    lines.push('', `**Commercial (private):** ${proj.commercial.pricing} ${proj.commercial.currency || 'IDR'} (${proj.commercial.billing_model}, ${proj.commercial.payment_status})`);
  }

  if (proj.docs && proj.docs.length) {
    lines.push('', '## Docs', ...proj.docs.map((d) => `- \`${d}\``));
  }

  const md = lines.join('\n').slice(0, 3200).trimEnd() + '\n';
  return {
    slug: proj.slug,
    chars: md.length,
    est_tokens: Math.ceil(md.length / 4),
    markdown: md
  };
}

function mutateProject(root, slug, updater) {
  return withWriteLock(root, () => {
    const fp = projectDossierPath(root, slug);
    if (!fs.existsSync(fp)) throw new Error(`Project dossier not found: ${slug}`);
    const { meta, body } = splitFrontmatter(fs.readFileSync(fp, 'utf8'));
    const nextMeta = updater({ ...meta, updated: today() });
    atomicWriteText(fp, formatMarkdown(nextMeta, body));
    return { slug: slugify(slug), path: `knowledge/projects/${slugify(slug)}/project.md`, meta: nextMeta };
  });
}

function addTodo(root, slug, todo) {
  return mutateProject(root, slug, (meta) => {
    const todos = Array.isArray(meta.todos) ? meta.todos.slice() : [];
    const nextNum = todos.length + 1;
    todos.push({
      id: todo.id || `T-${String(nextNum).padStart(2, '0')}`,
      title: String(todo.title || '').trim(),
      status: todo.status || 'open',
      priority: todo.priority || 'P2',
      due: todo.due || null,
      assignee: todo.assignee || 'owner'
    });
    return { ...meta, todos };
  });
}

function completeTodo(root, slug, todoId) {
  return mutateProject(root, slug, (meta) => {
    const todos = (Array.isArray(meta.todos) ? meta.todos : []).map((t) =>
      String(t.id).toLowerCase() === String(todoId).toLowerCase() ? { ...t, status: 'done' } : t
    );
    return { ...meta, todos };
  });
}

function addAppointment(root, slug, appt) {
  return mutateProject(root, slug, (meta) => {
    const appointments = Array.isArray(meta.appointments) ? meta.appointments.slice() : [];
    appointments.push({
      title: String(appt.title || '').trim(),
      at: appt.at || utcNowIso(),
      with: appt.with || '',
      location: appt.location || '',
      status: appt.status || 'scheduled'
    });
    return { ...meta, appointments };
  });
}

function getSchedule(root, { days = 30 } = {}) {
  const projects = listProjects(root);
  const nowStr = today();
  const limitDate = new Date(`${nowStr}T00:00:00Z`);
  limitDate.setUTCDate(limitDate.getUTCDate() + Number(days || 30));
  const limitStr = limitDate.toISOString().slice(0, 10);

  const events = [];
  for (const p of projects) {
    for (const a of Array.isArray(p.appointments) ? p.appointments : []) {
      if (a.status === 'cancelled' || a.status === 'done') continue;
      const d = String(a.at || '').slice(0, 10);
      if (days <= 0 || (d && d <= limitStr)) {
        events.push({ date: String(a.at || d), kind: 'appointment', project: p.slug, project_title: p.title, title: a.title, with: a.with || '', location: a.location || '', priority: p.priority });
      }
    }
    if (p.schedule && p.schedule.target_date) {
      const d = String(p.schedule.target_date).slice(0, 10);
      if (days <= 0 || (d && d <= limitStr)) {
        events.push({ date: d, kind: 'deadline', project: p.slug, project_title: p.title, title: p.schedule.next_milestone || `${p.title} target`, priority: p.priority });
      }
    }
    for (const t of Array.isArray(p.todos) ? p.todos : []) {
      if (t.status === 'done' || !t.due) continue;
      const d = String(t.due).slice(0, 10);
      if (days <= 0 || (d && d <= limitStr)) {
        events.push({ date: d, kind: 'todo', project: p.slug, project_title: p.title, title: `${t.id}: ${t.title}`, priority: t.priority || p.priority });
      }
    }
  }
  events.sort((a, b) => a.date.localeCompare(b.date));
  return events;
}

function getStakeholdersDirectory(root) {
  const map = new Map();
  for (const p of listProjects(root)) {
    for (const s of Array.isArray(p.stakeholders) ? p.stakeholders : []) {
      const key = s.entity_id || slugify(s.name || 'person');
      if (!map.has(key)) {
        map.set(key, { id: key, name: s.name || key, roles: new Set(), projects: [] });
      }
      const entry = map.get(key);
      if (s.role) entry.roles.add(s.role);
      entry.projects.push({ slug: p.slug, title: p.title, status: p.status, priority: p.priority, role: s.role || '' });
    }
  }
  return Array.from(map.values())
    .map((e) => ({ id: e.id, name: e.name, roles: Array.from(e.roles), projects: e.projects }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function relocateProject(root, slug, opts = {}) {
  const journalPath = path.join(root, 'factory', '_staging', 'relocate-journal.json');
  const cleanSlug = slugify(slug);

  if (opts.undo) {
    if (!fs.existsSync(journalPath)) throw new Error('No relocate journal found.');
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
    const entry = journal.reverse().find((j) => j.slug === cleanSlug && !j.undone);
    if (!entry) throw new Error(`No active relocation to undo for ${cleanSlug}`);
    if (!fs.existsSync(entry.to)) throw new Error(`Target missing for undo: ${entry.to}`);
    if (fs.existsSync(entry.from)) throw new Error(`Original path already exists: ${entry.from}`);
    fs.renameSync(entry.to, entry.from);
    setDeviceProjectOverride(root, cleanSlug, entry.from);
    entry.undone = true;
    atomicWriteText(journalPath, JSON.stringify(journal.reverse(), null, 2) + '\n');
    return { undone: true, slug: cleanSlug, restored_to: entry.from };
  }

  const dev = detectCurrentDevice(root);
  const raw = loadRawProjects(root).find((p) => p.slug === cleanSlug);
  if (!raw) throw new Error(`Project not found: ${cleanSlug}`);
  const fromPath = resolveProjectFolder(root, raw.meta, dev);
  if (!fromPath || !fs.existsSync(fromPath)) throw new Error(`Source folder not found locally: ${fromPath}`);
  const toBase = path.resolve(opts.to || path.join(root, 'projects'));
  const toPath = path.join(toBase, path.basename(fromPath));

  // Pre-flight checks (normalize separators so C:/ and C:\ compare equal on Windows)
  const normFrom = path.resolve(fromPath);
  const normTo = path.resolve(toPath);
  const sameDrive = path.parse(normFrom).root.toLowerCase() === path.parse(normTo).root.toLowerCase();
  const warnings = [];
  if (!sameDrive) warnings.push(`Cross-drive move (${fromPath} -> ${toPath}) is blocked for safety.`);
  if (fs.existsSync(toPath)) warnings.push(`Destination already exists: ${toPath}`);

  if (!opts.apply) {
    return { dry_run: true, slug: cleanSlug, from: fromPath, to: toPath, same_drive: sameDrive, warnings };
  }
  if (!sameDrive || fs.existsSync(toPath)) {
    throw new Error(`Pre-flight failed: ${warnings.join(' ')}`);
  }

  fs.mkdirSync(toBase, { recursive: true });
  fs.renameSync(fromPath, toPath);
  setDeviceProjectOverride(root, cleanSlug, toPath);

  const journal = fs.existsSync(journalPath) ? JSON.parse(fs.readFileSync(journalPath, 'utf8')) : [];
  journal.push({ slug: cleanSlug, from: fromPath, to: toPath, at: utcNowIso(), undone: false });
  atomicWriteText(journalPath, JSON.stringify(journal, null, 2) + '\n');

  return { dry_run: false, relocated: true, slug: cleanSlug, from: fromPath, to: toPath };
}

module.exports = {
  CATEGORY_DOCS,
  inspectWorkspace,
  loadRawProjects,
  loadActivityFiles,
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
  getStakeholdersDirectory,
  relocateProject
};
