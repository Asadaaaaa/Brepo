'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const { ensureVaultDirs, atomicWriteText } = require('../../tools/lib/model');
const { renderGitignore } = require('../../tools/lib/gitignore-template');
const { formatMarkdown } = require('../../tools/lib/yaml-io');
const {
  createProject,
  syncProjects,
  discoverProjects,
  importFromDiscovery,
  listProjects,
  buildProjectBrief,
  addTodo,
  completeTodo,
  addAppointment,
  getSchedule,
  relocateProject
} = require('../../tools/lib/projects');
const { addOrUpdateDevice } = require('../../tools/lib/devices');
const { lintVault } = require('../../tools/lib/lint');
const { rebuildVault } = require('../../tools/lib/rebuild');
const { createServerHandler } = require('../../tools/brepo-mcp');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

function makeTempVault() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brepo-v21-'));
  ensureVaultDirs(dir);
  const schemaSrc = path.join(REPO_ROOT, 'factory', 'schema');
  for (const file of fs.readdirSync(schemaSrc)) {
    fs.copyFileSync(path.join(schemaSrc, file), path.join(dir, 'factory', 'schema', file));
  }
  fs.writeFileSync(path.join(dir, '.gitignore'), renderGitignore({ includeBrepoRoot: true, includeGeneratedLocal: true }));
  return dir;
}

function hashDirectoryTree(dir) {
  const hash = crypto.createHash('sha256');
  function walk(curr) {
    const entries = fs.readdirSync(curr, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      const full = path.join(curr, ent.name);
      const rel = path.relative(dir, full).split(path.sep).join('/');
      if (ent.isDirectory()) {
        hash.update(`D:${rel}\n`);
        walk(full);
      } else if (ent.isFile()) {
        const content = fs.readFileSync(full);
        hash.update(`F:${rel}:${content.length}:`);
        hash.update(content);
        hash.update('\n');
      }
    }
  }
  walk(dir);
  return hash.digest('hex');
}

test('zero-intrusion: project sync leaves Git and non-Git project folders byte-for-byte untouched', async () => {
  const vault = makeTempVault();
  const prevEnv = process.env.BREPO_DEVICE;
  try {
    process.env.BREPO_DEVICE = 'pc-test';
    const ws = path.join(vault, 'projects');
    fs.mkdirSync(ws, { recursive: true });

    // 1. Git repo project
    const gitProj = path.join(ws, 'sample-api');
    fs.mkdirSync(gitProj, { recursive: true });
    fs.writeFileSync(path.join(gitProj, 'package.json'), JSON.stringify({ name: 'sample-api', dependencies: { express: '^4.0.0' } }));
    execFileSync('git', ['init', '-b', 'main'], { cwd: gitProj, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: gitProj, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: gitProj, stdio: 'ignore' });
    execFileSync('git', ['add', '.'], { cwd: gitProj, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'secret office commit message'], { cwd: gitProj, stdio: 'ignore' });

    // 2. Non-Git video project (with heavy skip dir node_modules / Media Cache)
    const vidProj = path.join(ws, 'demo-video');
    fs.mkdirSync(path.join(vidProj, 'Media Cache'), { recursive: true });
    fs.writeFileSync(path.join(vidProj, 'cut1.mp4'), 'fake');
    fs.writeFileSync(path.join(vidProj, 'Media Cache', 'cache.bin'), 'skip-me');

    createProject(vault, { slug: 'sample-api', title: 'Sample API', summary: 'Office API service.', category: 'software', ownership: 'office', folder: 'sample-api' });
    createProject(vault, { slug: 'demo-video', title: 'Demo Video', summary: 'Short video edit.', category: 'video', ownership: 'personal', folder: 'demo-video' });

    const beforeGitHash = hashDirectoryTree(gitProj);
    const beforeVidHash = hashDirectoryTree(vidProj);

    const syncRes = await syncProjects(vault);
    assert.equal(syncRes.present_count, 2);

    assert.equal(hashDirectoryTree(gitProj), beforeGitHash, 'Git repo was modified by project sync!');
    assert.equal(hashDirectoryTree(vidProj), beforeVidHash, 'Non-Git folder was modified by project sync!');

    // Verify office privacy_mode: minimal stripped commit message!
    const act = JSON.parse(fs.readFileSync(path.join(vault, syncRes.activity_file), 'utf8'));
    assert.equal(act.projects['sample-api'].privacy_mode, 'minimal');
    assert.equal(act.projects['sample-api'].recent_commits, undefined);
    assert.equal(act.projects['sample-api'].last_commit_msg, undefined);
    assert.equal(act.projects['sample-api'].branch, 'main');
    assert.equal(act.projects['demo-video'].file_count, 1); // Media Cache skipped!

    rebuildVault(vault);
    assert.equal(lintVault(vault, { strict: true }).ok, true);
  } finally {
    if (prevEnv === undefined) delete process.env.BREPO_DEVICE;
    else process.env.BREPO_DEVICE = prevEnv;
    fs.rmSync(vault, { recursive: true, force: true });
  }
});

test('multi-device per-device activity files merge conflict-free with held_on', async () => {
  const vault = makeTempVault();
  const prevEnv = process.env.BREPO_DEVICE;
  try {
    createProject(vault, { slug: 'alpha', title: 'Alpha', summary: 'Alpha project.', category: 'software', ownership: 'personal', folder: 'alpha' });
    const dirA = path.join(vault, 'devA', 'alpha');
    fs.mkdirSync(dirA, { recursive: true });
    fs.writeFileSync(path.join(dirA, 'notes.md'), 'hello');

    addOrUpdateDevice(vault, { id: 'pc-rumah', hostname: 'HOST-A', projectsRoot: path.join(vault, 'devA') });
    addOrUpdateDevice(vault, { id: 'laptop-kantor', hostname: 'HOST-B', projectsRoot: path.join(vault, 'devB') });

    process.env.BREPO_DEVICE = 'pc-rumah';
    await syncProjects(vault);

    process.env.BREPO_DEVICE = 'laptop-kantor';
    await syncProjects(vault);

    assert.equal(fs.existsSync(path.join(vault, 'factory/activity/pc-rumah.json')), true);
    assert.equal(fs.existsSync(path.join(vault, 'factory/activity/laptop-kantor.json')), true);

    const alpha = listProjects(vault).find((p) => p.slug === 'alpha');
    assert.deepEqual(alpha.held_on, ['pc-rumah']);
    assert.equal(alpha.latest_device, 'pc-rumah');
  } finally {
    if (prevEnv === undefined) delete process.env.BREPO_DEVICE;
    else process.env.BREPO_DEVICE = prevEnv;
    fs.rmSync(vault, { recursive: true, force: true });
  }
});

test('adaptive category docs create no bloated templates for mini projects', () => {
  const vault = makeTempVault();
  try {
    const mini = createProject(vault, { slug: 'mini-tool', title: 'Mini Tool', summary: 'Quick test.', category: 'software', ownership: 'personal', mini: true });
    assert.equal(mini.docs.length, 0);

    const acad = createProject(vault, { slug: 'skripsi', title: 'Skripsi', summary: 'CS thesis.', category: 'academic', ownership: 'academic' });
    assert.ok(acad.docs.some((d) => d.endsWith('outline.md')));
    assert.ok(acad.docs.some((d) => d.endsWith('advisor-log.md')));
    assert.ok(!acad.docs.some((d) => d.endsWith('business-plan.md')));

    const biz = createProject(vault, { slug: 'client-web', title: 'Client Web', summary: 'Paid website.', category: 'business', ownership: 'client', pricing: 9000000 });
    assert.ok(biz.docs.some((d) => d.endsWith('business-plan.md')));

    // Brief hides commercial unless includePrivate=true
    const briefPub = buildProjectBrief(vault, 'client-web');
    assert.ok(!briefPub.markdown.includes('9000000'));
    const briefPriv = buildProjectBrief(vault, 'client-web', { includePrivate: true });
    assert.ok(briefPriv.markdown.includes('9000000'));
  } finally {
    fs.rmSync(vault, { recursive: true, force: true });
  }
});

test('discover, import, todo, appoint, schedule, and relocate with undo work cleanly', () => {
  const vault = makeTempVault();
  const extWs = fs.mkdtempSync(path.join(os.tmpdir(), 'brepo-extws-'));
  try {
    const appDir = path.join(extWs, 'cool-app');
    fs.mkdirSync(path.join(appDir, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(appDir, 'package.json'), '{"name":"cool-app"}');
    fs.mkdirSync(path.join(extWs, '#Test'), { recursive: true });

    const disc = discoverProjects(vault, extWs);
    assert.equal(disc.count, 2);
    assert.equal(disc.items.find((i) => i.folder_name === '#Test').suggested_category, 'scratch');

    const dry = importFromDiscovery(vault, { apply: false });
    assert.equal(dry.would_import, 1);
    const imp = importFromDiscovery(vault, { apply: true });
    assert.equal(imp.imported_count, 1);

    addTodo(vault, 'cool-app', { title: 'Ship MVP', priority: 'P0', due: '2026-12-28' });
    completeTodo(vault, 'cool-app', 'T-01');
    addAppointment(vault, 'cool-app', { title: 'Demo', at: '2026-12-29T10:00:00Z' });
    const sched = getSchedule(vault, { days: 30 });
    assert.equal(sched.some((e) => e.kind === 'appointment' && e.project === 'cool-app'), true);

    // Relocate apply + undo (same OS temp drive)
    const destWs = path.join(vault, 'projects');
    const rel = relocateProject(vault, 'cool-app', { to: destWs, apply: true });
    assert.equal(rel.relocated, true);
    assert.equal(fs.existsSync(rel.to), true);
    const und = relocateProject(vault, 'cool-app', { undo: true });
    assert.equal(und.undone, true);
    assert.equal(fs.existsSync(appDir), true);
  } finally {
    fs.rmSync(vault, { recursive: true, force: true });
    fs.rmSync(extWs, { recursive: true, force: true });
  }
});

test('lint guards reject binary files, office pricing leaks, and missing projects/ gitignore', () => {
  const vault = makeTempVault();
  try {
    createProject(vault, { slug: 'office-svc', title: 'Office Svc', summary: 'Internal service.', category: 'software', ownership: 'office' });
    // Inject binary file inside tracked knowledge/
    fs.writeFileSync(path.join(vault, 'knowledge', 'notes', 'bad.png'), 'not-a-text-file');
    // Remove projects/ from .gitignore
    fs.writeFileSync(path.join(vault, '.gitignore'), 'local-only/\n');
    // Inject commercial pricing on office project (where privacy.yaml sets omit)
    const prPath = path.join(vault, 'knowledge/projects/office-svc/project.md');
    const raw = fs.readFileSync(prPath, 'utf8');
    fs.writeFileSync(prPath, raw.replace('updated:', 'commercial:\n  pricing: 100\nupdated:'));

    const lint = lintVault(vault, { strict: true });
    assert.equal(lint.ok, false);
    assert.ok(lint.errors.some((e) => e.includes('size-guard')));
    assert.ok(lint.errors.some((e) => e.includes('projects/')));
    assert.ok(lint.errors.some((e) => e.includes('commercial: omit')));
  } finally {
    fs.rmSync(vault, { recursive: true, force: true });
  }
});

test('token-budget benchmark: 300 synthetic nodes stay inside hard caps', () => {
  const vault = makeTempVault();
  try {
    for (let i = 0; i < 300; i++) {
      atomicWriteText(
        path.join(vault, `knowledge/notes/memories/note-${i}.md`),
        formatMarkdown({ type: 'note', id: `note-${i}`, title: `Synthetic Note ${i}`, authoritative: false, tags: ['bench'], summary: `Short summary for benchmark note ${i}.` }, `Body text for note ${i} about local-first architecture.`)
      );
    }
    const res = rebuildVault(vault);
    assert.ok(res.indexChars <= 6000, `INDEX.md too large: ${res.indexChars} chars`);
    assert.ok(res.brainDataBytes <= 1500000, `brain-data.js too large: ${res.brainDataBytes} bytes`);

    const bootExec = fs.readFileSync(path.join(vault, '_generated/views/bootstrap-executor.md'), 'utf8');
    assert.ok(bootExec.length <= 5000, `bootstrap-executor.md too large: ${bootExec.length} chars`);
    assert.equal(fs.existsSync(path.join(REPO_ROOT, '.aiignore')), true);
    assert.equal(fs.existsSync(path.join(REPO_ROOT, '.geminiignore')), true);
  } finally {
    fs.rmSync(vault, { recursive: true, force: true });
  }
});

test('MCP exposes 4 project tools and blocks brepo_project_new in --read-only', async () => {
  const vault = makeTempVault();
  try {
    createProject(vault, { slug: 'mcp-demo', title: 'MCP Demo', summary: 'Demo project.', category: 'software', ownership: 'personal' });
    rebuildVault(vault);

    const ro = createServerHandler({ vault, readOnly: true, actor: 'agent-owner-00000001', defaultTrust: 'owner', noAutoBuild: true });
    const listResp = await ro.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'brepo_project_list', arguments: {} } });
    assert.ok(listResp.result.content[0].text.includes('mcp-demo'));

    const briefResp = await ro.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'brepo_project_brief', arguments: { slug: 'mcp-demo' } } });
    assert.ok(briefResp.result.content[0].text.includes('MCP Demo'));

    const blocked = await ro.handleMessage({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'brepo_project_new', arguments: { slug: 'x', title: 'X', summary: 'X', category: 'other', ownership: 'personal' } }
    });
    assert.ok(blocked.error && /read-only/i.test(blocked.error.message));
  } finally {
    fs.rmSync(vault, { recursive: true, force: true });
  }
});
