(function () {
  'use strict';

  if (!window.BRAIN_DATA) {
    const banner = document.getElementById('missing-data-banner');
    const appEl = document.getElementById('app');
    if (banner) banner.classList.remove('hidden');
    if (appEl) appEl.classList.add('hidden');
    return;
  }

  const data = window.BRAIN_DATA;
  const nodes = data.nodes || [];
  const links = data.links || [];
  const health = data.health || {};
  const colors = window.BREPO_FOLDER_COLORS || {};

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const byPath = new Map(nodes.map((n) => [n.path.toLowerCase(), n]));
  const byRecordId = new Map(nodes.map((n) => [String(n.recordId || '').toLowerCase(), n]));
  const bySlug = new Map();
  nodes.forEach((n) => {
    if (!bySlug.has(n.slug.toLowerCase())) bySlug.set(n.slug.toLowerCase(), n);
  });

  function resolveNode(ref) {
    const clean = String(ref || '').replace(/^\//, '').toLowerCase();
    return byPath.get(clean) || byId.get(clean) || byRecordId.get(clean) || bySlug.get(clean) || null;
  }

  function openByPath(relPath) {
    const n = resolveNode(relPath);
    if (n) openNode(n.id);
  }

  // Safe localStorage wrapper for file://
  const CART_KEY = 'brepo_context_cart_v2';
  function loadCart() {
    try {
      const raw = localStorage.getItem(CART_KEY);
      return raw ? new Set(JSON.parse(raw)) : new Set();
    } catch (_) {
      return new Set();
    }
  }
  function saveCart(set) {
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(Array.from(set)));
    } catch (_) {}
  }

  async function copyText(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg || 'Copied to clipboard');
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast(successMsg || 'Copied to clipboard');
    }
  }

  const state = {
    tab: 'brain',
    prevTab: 'brain',
    exploreTab: 'search',
    contextTab: 'cart',
    bootstrapProfile: 'personal',
    activeNode: null,
    activeTag: null,
    cart: loadCart()
  };

  // DOM refs
  const navBtns = document.querySelectorAll('.nav-btn');
  const views = document.querySelectorAll('.view');
  const statsPill = document.getElementById('stats-pill');
  const versionPill = document.getElementById('version-pill');
  const devicePill = document.getElementById('device-pill');
  const projectsBadge = document.getElementById('projects-badge');
  const factoryBadge = document.getElementById('factory-badge');
  const cartBadge = document.getElementById('cart-badge');
  const toastEl = document.getElementById('toast');

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.add('hidden'), 2200);
  }

  function updateBadges() {
    const cartCount = state.cart.size;
    cartBadge.textContent = String(cartCount);
    cartBadge.classList.toggle('hidden', cartCount === 0);

    const openTodos = health.openTodos || 0;
    if (projectsBadge) {
      projectsBadge.textContent = String(openTodos);
      projectsBadge.classList.toggle('hidden', openTodos === 0);
    }

    const queueCount = (health.openSignals || 0) + (health.pendingProposals || 0);
    factoryBadge.textContent = String(queueCount);
    factoryBadge.classList.toggle('hidden', queueCount === 0);
  }

  function switchTab(tabName) {
    if (tabName !== 'reader') state.prevTab = tabName;
    state.tab = tabName;
    views.forEach((v) => v.classList.toggle('active', v.id === `view-${tabName}`));
    navBtns.forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
    if (tabName === 'brain' && graph) graph.resize();
    if (tabName === 'projects' && projectsCtrl) projectsCtrl.render();
    if (tabName === 'factory' && factoryCtrl) factoryCtrl.render();
    if (tabName === 'explore') renderExploreView();
    if (tabName === 'context') renderContextView();
  }

  navBtns.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Header stats
  statsPill.textContent = `${nodes.length}`;
  if (versionPill) versionPill.textContent = `v${data.specVersion || '2.1'}`;
  if (devicePill) devicePill.textContent = `device: ${(data.currentDevice && data.currentDevice.id) || 'local'}`;
  document.getElementById('files-count').textContent = `${nodes.length} records`;

  // Graph
  const canvas = document.getElementById('brain-canvas');
  const graph = new window.BrainGraph(canvas, data, {
    onSelect: (node) => openNode(node.id)
  });

  document.getElementById('reset-graph-btn').addEventListener('click', () => graph.resetView());

  const GRAPH_SETTINGS_KEY = 'brepo_graph_settings_v5';
  const graphPanel = document.getElementById('graph-controls-panel');
  const graphSettingsBtn = document.getElementById('graph-settings-btn');
  const graphLocalBtn = document.getElementById('graph-local-btn');

  function loadGraphSettings() {
    try {
      const raw = localStorage.getItem(GRAPH_SETTINGS_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }
  function saveGraphSettings(s) {
    try {
      localStorage.setItem(GRAPH_SETTINGS_KEY, JSON.stringify(s));
    } catch (_) {}
  }

  const sliderBindings = [
    ['opt-text-fade', 'val-text-fade', 'textFadeThreshold', 2],
    ['opt-node-size', 'val-node-size', 'nodeSizeScale', 1],
    ['opt-link-thick', 'val-link-thick', 'linkThickness', 1],
    ['opt-center-force', 'val-center-force', 'centerForce', 2],
    ['opt-repel-force', 'val-repel-force', 'repelForce', 0],
    ['opt-link-force', 'val-link-force', 'linkForce', 1],
    ['opt-link-dist', 'val-link-dist', 'linkDistance', 0],
    ['opt-local-depth', 'val-local-depth', 'localDepth', 0]
  ];

  function syncGraphControlsUI(s) {
    document.getElementById('opt-factory').checked = Boolean(s.showFactory);
    document.getElementById('opt-superseded').checked = Boolean(s.showSuperseded);
    document.getElementById('opt-orphans').checked = Boolean(s.showOrphans);
    document.getElementById('opt-lineage-links').checked = s.showLineageLinks !== false;
    document.getElementById('opt-supersedes-links').checked = s.showSupersedesLinks !== false;
    document.getElementById('opt-weak-links').checked = Boolean(s.showWeakLinks);
    document.getElementById('opt-cluster-groups').checked = s.clusterByGroup !== false;
    document.getElementById('opt-arrows').checked = Boolean(s.showArrows);
    document.getElementById('opt-as-of').value = s.asOfDate || '';
    sliderBindings.forEach(([inputId, valId, key, decimals]) => {
      const input = document.getElementById(inputId);
      const valEl = document.getElementById(valId);
      if (input && valEl && s[key] !== undefined) {
        input.value = String(s[key]);
        valEl.textContent = Number(s[key]).toFixed(decimals);
      }
    });
  }

  const savedGraphSettings = loadGraphSettings();
  if (savedGraphSettings) graph.updateSettings(savedGraphSettings);
  syncGraphControlsUI(graph.settings);

  graphSettingsBtn.addEventListener('click', () => {
    const isHidden = graphPanel.classList.toggle('hidden');
    graphSettingsBtn.setAttribute('aria-expanded', String(!isHidden));
    graphSettingsBtn.classList.toggle('active', !isHidden);
  });

  document.getElementById('graph-defaults-btn').addEventListener('click', () => {
    const defaults = graph.resetSettings();
    syncGraphControlsUI(defaults);
    saveGraphSettings(defaults);
  });

  document.getElementById('graph-search-input').addEventListener('input', (e) => {
    graph.setSearch(e.target.value);
  });

  const toggleBindings = [
    ['opt-factory', 'showFactory'],
    ['opt-superseded', 'showSuperseded'],
    ['opt-orphans', 'showOrphans'],
    ['opt-lineage-links', 'showLineageLinks'],
    ['opt-supersedes-links', 'showSupersedesLinks'],
    ['opt-weak-links', 'showWeakLinks'],
    ['opt-cluster-groups', 'clusterByGroup'],
    ['opt-arrows', 'showArrows']
  ];
  toggleBindings.forEach(([id, key]) => {
    document.getElementById(id).addEventListener('change', (e) => {
      graph.updateSettings({ [key]: e.target.checked });
      saveGraphSettings(graph.settings);
    });
  });

  document.getElementById('opt-as-of').addEventListener('change', (e) => {
    graph.updateSettings({ asOfDate: e.target.value });
    saveGraphSettings(graph.settings);
  });
  document.getElementById('opt-as-of-clear').addEventListener('click', () => {
    document.getElementById('opt-as-of').value = '';
    graph.updateSettings({ asOfDate: '' });
    saveGraphSettings(graph.settings);
  });

  const graphGroupsList = document.getElementById('graph-groups-list');
  function renderGraphGroups() {
    if (!graphGroupsList) return;
    graphGroupsList.innerHTML = '';
    graph.getGroups().forEach((g) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'graph-group-item' + (graph.filterGroup === g.name ? ' active' : '');
      btn.innerHTML = `<span class="graph-group-left"><span class="dot" style="background:${g.color}"></span><span class="truncate">${g.name}</span></span><span class="mono muted">${g.count}</span>`;
      btn.addEventListener('click', () => {
        graph.setGroupFilter(g.name);
        syncGraphControlsUI(graph.settings);
        renderGraphGroups();
      });
      graphGroupsList.appendChild(btn);
    });
  }
  renderGraphGroups();

  sliderBindings.forEach(([inputId, valId, key, decimals]) => {
    const input = document.getElementById(inputId);
    const valEl = document.getElementById(valId);
    input.addEventListener('input', (e) => {
      const num = parseFloat(e.target.value);
      valEl.textContent = num.toFixed(decimals);
      graph.updateSettings({ [key]: num });
      saveGraphSettings(graph.settings);
    });
  });

  let localGraphActive = false;
  graphLocalBtn.addEventListener('click', () => {
    if (!state.activeNode) return;
    localGraphActive = !localGraphActive;
    graphLocalBtn.classList.toggle('active', localGraphActive);
    graph.setLocalNode(localGraphActive ? state.activeNode.id : null);
  });

  // Top Plane Filter Pills
  const categoryPills = document.getElementById('category-pills');
  const planes = ['all', 'sources', 'knowledge', 'factory', 'agents'];
  planes.forEach((p) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pill' + (p === 'all' ? ' active' : '');
    btn.innerHTML = p === 'all'
      ? 'All'
      : `<span class="dot" style="background:${colors[p] || '#E4E4E7'}"></span>${p}`;
    btn.addEventListener('click', () => {
      categoryPills.querySelectorAll('.pill').forEach((el) => el.classList.remove('active'));
      btn.classList.add('active');
      graph.setFilter(p);
      syncGraphControlsUI(graph.settings);
    });
    categoryPills.appendChild(btn);
  });

  // Recursive 4-Plane Folder Tree
  function buildFolderTree(items) {
    const root = { name: '', path: '', folders: new Map(), files: [] };
    items.forEach((n) => {
      const parts = String(n.path || '').split('/').filter(Boolean);
      let curr = root;
      for (let i = 0; i < parts.length - 1; i++) {
        const seg = parts[i];
        const segPath = parts.slice(0, i + 1).join('/');
        if (!curr.folders.has(seg)) {
          curr.folders.set(seg, { name: seg, path: segPath, folders: new Map(), files: [] });
        }
        curr = curr.folders.get(seg);
      }
      curr.files.push(n);
    });
    return root;
  }

  function countTreeFiles(node) {
    let total = node.files.length;
    node.folders.forEach((child) => { total += countTreeFiles(child); });
    return total;
  }

  function renderTreeBranch(branch, depth, isDesktop) {
    const frag = document.createDocumentFragment();
    const sortedFolders = Array.from(branch.folders.values()).sort((a, b) => a.name.localeCompare(b.name));
    const sortedFiles = branch.files.slice().sort((a, b) => a.title.localeCompare(b.title));

    sortedFolders.forEach((sub) => {
      const details = document.createElement('details');
      details.className = isDesktop ? 'tree-folder' : 'files-folder';
      if (depth < 1 || sub.path === 'knowledge/notes') details.open = true;

      const summary = document.createElement('summary');
      summary.className = isDesktop ? 'tree-folder-head' : 'folder-title folder-summary';
      const dotColor = colors[sub.path] || colors[sub.path.split('/').slice(0, 2).join('/')] || colors[sub.path.split('/')[0]] || '#A1A1AA';
      const count = countTreeFiles(sub);
      summary.innerHTML = `<span class="tree-caret">▸</span><span class="dot" style="background:${dotColor}"></span><span class="truncate">${window.BrepoParser.escapeHtml(sub.name)}/</span><span class="mono muted tree-count">${count}</span>`;
      details.appendChild(summary);

      const childrenWrap = document.createElement('div');
      childrenWrap.className = isDesktop ? 'tree-children' : 'files-children';
      childrenWrap.appendChild(renderTreeBranch(sub, depth + 1, isDesktop));
      details.appendChild(childrenWrap);
      frag.appendChild(details);
    });

    sortedFiles.forEach((n) => {
      if (isDesktop) {
        const item = document.createElement('div');
        item.className = 'tree-item truncate' + (state.activeNode && state.activeNode.id === n.id ? ' active' : '');
        item.dataset.treeNodeId = n.id;
        item.textContent = n.title;
        item.title = n.path;
        item.addEventListener('click', () => openNode(n.id));
        frag.appendChild(item);
      } else {
        const row = document.createElement('div');
        row.className = 'file-row';
        row.innerHTML = `
          <div class="file-row-main">
            <div class="file-row-title truncate">${window.BrepoParser.escapeHtml(n.title)}</div>
            <div class="file-row-sub mono truncate">${window.BrepoParser.escapeHtml(n.path)}</div>
          </div>
          <div class="file-row-badges">
            ${n.trust === 'external' ? '<span class="tag-badge badge-warn">external</span>' : ''}
            ${n.sensitivity === 'private' ? '<span class="tag-badge tag-private">private</span>' : ''}
          </div>
        `;
        row.addEventListener('click', () => openNode(n.id));
        frag.appendChild(row);
      }
    });

    return frag;
  }

  function renderFiles() {
    const filesList = document.getElementById('files-list');
    const desktopTree = document.getElementById('desktop-tree');
    filesList.innerHTML = '';
    desktopTree.innerHTML = '';

    ['sources', 'knowledge', 'factory', 'agents'].forEach((plane) => {
      const group = nodes.filter((n) => n.plane === plane);
      if (!group.length) return;
      const tree = buildFolderTree(group);
      const topBranch = tree.folders.get(plane);
      if (!topBranch) return;
      const holder = { folders: new Map([[plane, topBranch]]), files: [] };

      const mobileWrap = document.createElement('div');
      mobileWrap.className = 'folder-group';
      mobileWrap.appendChild(renderTreeBranch(holder, 0, false));
      filesList.appendChild(mobileWrap);

      const desktopWrap = document.createElement('div');
      desktopWrap.className = 'folder-group';
      desktopWrap.appendChild(renderTreeBranch(holder, 0, true));
      desktopTree.appendChild(desktopWrap);
    });
  }

  // Reader & Right Inspector
  function openNode(nodeId) {
    const node = byId.get(nodeId);
    if (!node) return;
    state.activeNode = node;

    document.querySelectorAll('[data-tree-node-id]').forEach((el) => {
      el.classList.toggle('active', el.dataset.treeNodeId === node.id);
    });
    graphLocalBtn.classList.remove('hidden');
    if (localGraphActive) graph.setLocalNode(node.id);

    document.getElementById('reader-path').textContent = node.path;
    const bodyEl = document.getElementById('reader-body');
    const headerHtml = window.BrepoParser.renderRecordHeader(node);

    if (node.ext === '.md') {
      bodyEl.innerHTML = headerHtml + window.BrepoParser.renderMarkdown(node.content, resolveNode);
      bodyEl.querySelectorAll('.wikilink[data-node-id]').forEach((el) => {
        el.addEventListener('click', () => openNode(el.dataset.nodeId));
      });
    } else if (node.ext === '.json') {
      bodyEl.innerHTML = headerHtml + `<h1>${window.BrepoParser.escapeHtml(node.title)}</h1>` + window.BrepoParser.renderJSON(node.content);
    } else if (node.ext === '.html') {
      bodyEl.innerHTML = headerHtml + `<h1>${window.BrepoParser.escapeHtml(node.title)}</h1>` + window.BrepoParser.renderHTMLFrame(node.path);
    }

    updateReaderCartBtn();
    renderInspector(node);
    switchTab('reader');

    if (window.innerWidth >= 768) {
      document.getElementById('inspector').classList.remove('hidden');
    }
  }

  function updateReaderCartBtn() {
    const btn = document.getElementById('reader-cart-btn');
    if (!state.activeNode) return;
    btn.textContent = state.cart.has(state.activeNode.id) ? '✓ In Context' : '+ Context';
  }

  document.getElementById('reader-back-btn').addEventListener('click', () => switchTab(state.prevTab || 'brain'));
  document.getElementById('reader-cart-btn').addEventListener('click', () => {
    if (!state.activeNode) return;
    toggleCart(state.activeNode.id);
    updateReaderCartBtn();
  });
  document.getElementById('reader-inspect-btn').addEventListener('click', () => {
    document.getElementById('inspector').classList.toggle('hidden');
  });
  document.getElementById('close-inspector-btn').addEventListener('click', () => {
    document.getElementById('inspector').classList.add('hidden');
  });

  function renderInspector(node) {
    const el = document.getElementById('inspector-content');
    const esc = window.BrepoParser.escapeHtml;
    const backlinks = links
      .filter((l) => l.target === node.id && (l.strength === 'strong' || l.strength === 'lineage'))
      .map((l) => ({ node: byId.get(l.source), label: l.label || l.strength }))
      .filter((x) => x.node);

    const chain = (data.lineage && data.lineage[node.id]) || [];
    const lineageHtml = window.BrepoFactory ? window.BrepoFactory.renderLineageHtml(chain) : '';
    const whyCmd = `node tools/brepo.js query why ${node.type} ${node.recordId || node.slug}`;

    const openSigs = ((data.factory && data.factory.signals) || []).filter((s) => {
      return (s.status === 'open' || s.status === 'proposed') &&
        ((s.related_paths || []).includes(node.path) || (s.evidence || []).includes(node.path));
    });

    const tagsHtml = (node.tags || []).length
      ? node.tags.map((t) => `<span class="tag-badge">#${esc(t)}</span>`).join(' ')
      : '<span class="muted" style="font-size:12px;">None</span>';

    const backlinksHtml = backlinks.length
      ? backlinks.map((b) => `<div class="tree-item" data-id="${esc(b.node.id)}">↗ <span class="truncate">${esc(b.node.title)}</span></div>`).join('')
      : '<div class="muted" style="font-size:12px;">No backlinks</div>';

    const supersedesHtml = node.supersedes
      ? `<div class="tree-item" data-open-path="${esc(node.supersedes)}">⟲ ${esc(node.supersedes)}</div>`
      : '';

    const sigsHtml = openSigs.length
      ? openSigs.map((s) => `<div class="tree-item" data-open-path="${esc(s.path)}">! ${esc(s.summary)}</div>`).join('')
      : '';

    el.innerHTML = `
      <div class="meta-block">
        <div class="meta-label">Title</div>
        <div>${esc(node.title)}</div>
      </div>
      <div class="meta-block">
        <div class="meta-label">Plane / Type / Status</div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;">
          <span class="tag-badge badge-plane">${esc(node.plane)}</span>
          <span class="tag-badge">${esc(node.type)}</span>
          <span class="tag-badge">${esc(node.status || 'active')}</span>
          <span class="tag-badge ${node.trust === 'external' ? 'badge-warn' : ''}">trust:${esc(node.trust)}</span>
          <span class="tag-badge ${node.sensitivity === 'private' ? 'tag-private' : ''}">${esc(node.sensitivity)}</span>
        </div>
      </div>
      <div class="meta-block">
        <div class="meta-label">Updated / Digest</div>
        <div class="mono" style="font-size:11px;">${esc(node.updated)}</div>
        <div class="mono muted truncate" style="font-size:10px;" title="${esc(node.digest || '')}">${esc(String(node.digest || '').slice(0, 26))}…</div>
      </div>
      ${supersedesHtml ? `<div class="meta-block"><div class="meta-label">Supersedes</div>${supersedesHtml}</div>` : ''}
      ${sigsHtml ? `<div class="meta-block"><div class="meta-label">Open Signals (${openSigs.length})</div>${sigsHtml}</div>` : ''}
      <div class="meta-block">
        <div class="meta-label">Tags</div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;">${tagsHtml}</div>
      </div>
      <div class="meta-block">
        <div class="meta-label">Provenance Lineage (Why)</div>
        ${lineageHtml}
        <button id="insp-copy-why" class="btn-ghost mono" type="button" style="margin-top:6px;width:100%;">Copy query why CLI</button>
      </div>
      <div class="meta-block">
        <div class="meta-label">Backlinks (${backlinks.length})</div>
        <div>${backlinksHtml}</div>
      </div>
    `;

    el.querySelectorAll('.tree-item[data-id]').forEach((item) => {
      item.addEventListener('click', () => openNode(item.dataset.id));
    });
    el.querySelectorAll('[data-open-path]').forEach((item) => {
      item.addEventListener('click', () => openByPath(item.getAttribute('data-open-path')));
    });
    const copyWhyBtn = document.getElementById('insp-copy-why');
    if (copyWhyBtn) copyWhyBtn.addEventListener('click', () => copyText(whyCmd, 'query why command copied'));
  }

  // Projects View Controller
  const projectsCtrl = window.BrepoProjects
    ? window.BrepoProjects.createProjectsController({
        data,
        openByPath,
        copyText,
        showToast
      })
    : null;

  // Explore sub-tabs (BM25 Search | 4-Plane Files)
  const exploreTabs = document.querySelectorAll('.explore-subtab');
  function renderExploreView() {
    exploreTabs.forEach((b) => b.classList.toggle('active', b.dataset.exploreTab === state.exploreTab));
    document.getElementById('explore-pane-search').classList.toggle('hidden', state.exploreTab !== 'search');
    document.getElementById('explore-pane-files').classList.toggle('hidden', state.exploreTab !== 'files');
    if (state.exploreTab === 'search') renderSearch();
  }
  exploreTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.exploreTab = btn.dataset.exploreTab;
      renderExploreView();
    });
  });

  // Factory View Controller
  const factoryCtrl = window.BrepoFactory
    ? window.BrepoFactory.createFactoryController({
        data,
        openByPath,
        copyText,
        showToast
      })
    : null;

  // BM25 Search View
  const searchInput = document.getElementById('search-input');
  const searchIncNotes = document.getElementById('search-inc-notes');
  const searchIncSources = document.getElementById('search-inc-sources');
  const searchType = document.getElementById('search-type');
  const searchTrust = document.getElementById('search-trust');
  const searchAsOf = document.getElementById('search-as-of');
  const tagFiltersEl = document.getElementById('tag-filters');
  const searchResultsEl = document.getElementById('search-results');

  function renderTagFilters() {
    const allTags = Array.from(new Set(nodes.flatMap((n) => n.tags || []))).sort();
    tagFiltersEl.innerHTML = '';
    allTags.forEach((tag) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill mono' + (state.activeTag === tag ? ' active' : '');
      btn.textContent = `#${tag}`;
      btn.addEventListener('click', () => {
        state.activeTag = state.activeTag === tag ? null : tag;
        renderTagFilters();
        renderSearch();
      });
      tagFiltersEl.appendChild(btn);
    });
  }

  function renderSearch() {
    const q = searchInput.value.trim();
    const hits = window.BrepoSearch
      ? window.BrepoSearch.search(data.searchIndex, q, {
          includeNotes: searchIncNotes.checked,
          includeSources: searchIncSources.checked,
          type: searchType.value || null,
          trust: searchTrust.value || null,
          asOf: searchAsOf.value || null,
          tag: state.activeTag || null,
          limit: 50
        })
      : [];

    searchResultsEl.innerHTML = '';
    if (!hits.length) {
      searchResultsEl.innerHTML = '<div class="muted" style="padding:12px;">No matching records.</div>';
      return;
    }

    const esc = window.BrepoParser.escapeHtml;
    hits.forEach((h) => {
      const row = document.createElement('div');
      row.className = 'file-row';
      row.innerHTML = `
        <div class="file-row-main">
          <div class="file-row-title truncate">${esc(h.title)}</div>
          <div class="file-row-sub mono truncate">${esc(h.path)}</div>
          ${h.snippet ? `<div class="file-row-snippet truncate">${esc(h.snippet)}</div>` : ''}
        </div>
        <div class="file-row-badges">
          <span class="tag-badge mono">${h.score}</span>
          <span class="tag-badge ${h.trust === 'external' ? 'badge-warn' : ''}">${esc(h.type)}</span>
        </div>
      `;
      row.addEventListener('click', () => openByPath(h.path));
      searchResultsEl.appendChild(row);
    });
  }

  [searchInput, searchIncNotes, searchIncSources, searchType, searchTrust, searchAsOf].forEach((el) => {
    el.addEventListener('input', renderSearch);
    el.addEventListener('change', renderSearch);
  });

  // Context Hub (Manual Cart | Bootstrap | Sleep Pack)
  const ctxTabs = document.querySelectorAll('.context-subtab');
  const ctxHeaderActions = document.getElementById('context-header-actions');

  function renderContextView() {
    ctxTabs.forEach((b) => b.classList.toggle('active', b.dataset.contextTab === state.contextTab));
    document.getElementById('context-pane-cart').classList.toggle('hidden', state.contextTab !== 'cart');
    document.getElementById('context-pane-bootstrap').classList.toggle('hidden', state.contextTab !== 'bootstrap');
    document.getElementById('context-pane-sleep').classList.toggle('hidden', state.contextTab !== 'sleep');
    ctxHeaderActions.classList.toggle('hidden', state.contextTab !== 'cart');

    if (state.contextTab === 'cart') renderContextCart();
    else if (state.contextTab === 'bootstrap') renderBootstrapPane();
    else if (state.contextTab === 'sleep') renderSleepPane();
  }

  ctxTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.contextTab = btn.dataset.contextTab;
      renderContextView();
    });
  });

  function toggleCart(id) {
    if (state.cart.has(id)) state.cart.delete(id);
    else state.cart.add(id);
    saveCart(state.cart);
    updateBadges();
    if (state.tab === 'context' && state.contextTab === 'cart') renderContextCart();
  }

  function renderContextCart() {
    const list = document.getElementById('context-list');
    const esc = window.BrepoParser.escapeHtml;
    list.innerHTML = '';
    nodes.forEach((n) => {
      const checked = state.cart.has(n.id);
      const row = document.createElement('div');
      row.className = 'file-row';
      row.innerHTML = `
        <div class="file-row-main">
          <div class="file-row-title truncate">${esc(n.title)}</div>
          <div class="file-row-sub mono truncate">${esc(n.path)}</div>
        </div>
        <div class="file-row-badges">
          ${n.trust === 'external' ? '<span class="tag-badge badge-warn">external</span>' : ''}
          ${n.sensitivity === 'private' ? '<span class="tag-badge tag-private">private</span>' : ''}
          <input type="checkbox" ${checked ? 'checked' : ''} aria-label="Include ${esc(n.title)}" />
        </div>
      `;
      row.addEventListener('click', (e) => {
        if (e.target.tagName !== 'INPUT') toggleCart(n.id);
      });
      row.querySelector('input').addEventListener('change', () => toggleCart(n.id));
      list.appendChild(row);
    });
  }

  function renderBootstrapPane() {
    const profilesWrap = document.getElementById('bootstrap-profiles');
    const meterEl = document.getElementById('bootstrap-meter');
    const previewEl = document.getElementById('bootstrap-preview');
    const bootstraps = data.bootstraps || {};
    const names = Object.keys(bootstraps);

    profilesWrap.innerHTML = '';
    names.forEach((name) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pill mono' + (state.bootstrapProfile === name ? ' active' : '');
      btn.textContent = name;
      btn.addEventListener('click', () => {
        state.bootstrapProfile = name;
        renderBootstrapPane();
      });
      profilesWrap.appendChild(btn);
    });

    const b = bootstraps[state.bootstrapProfile];
    if (!b) {
      meterEl.innerHTML = '';
      previewEl.innerHTML = '<div class="muted">No bootstrap compiled. Run node build.js.</div>';
      return;
    }

    const pct = Math.min(100, Math.round((b.used_chars / Math.max(1, b.budget_chars)) * 100));
    meterEl.innerHTML = `
      <div class="conf-row">
        <span class="mono">${b.used_chars} / ${b.budget_chars} chars (~${b.est_tokens} tokens, ${pct}%)</span>
        <div class="conf-track"><div class="conf-fill" style="width:${pct}%"></div></div>
      </div>
      <div class="mono muted" style="font-size:10px;margin-top:4px;">Included: ${window.BrepoParser.escapeHtml((b.included || []).join(', ') || 'none')}</div>
    `;
    previewEl.innerHTML = `<pre class="preview-pre">${window.BrepoParser.escapeHtml(b.markdown || '')}</pre>`;
  }

  function renderSleepPane() {
    const previewEl = document.getElementById('sleep-preview');
    previewEl.innerHTML = `<pre class="preview-pre">${window.BrepoParser.escapeHtml(data.sleepPackPreview || 'No sleep pack preview built.')}</pre>`;
  }

  document.getElementById('bulk-add-btn').addEventListener('click', () => {
    nodes.forEach((n) => {
      const hasCommercial = Boolean(n.meta && n.meta.commercial && n.meta.commercial.pricing !== null && n.meta.commercial.pricing !== undefined);
      if (n.sensitivity !== 'private' && n.plane !== 'factory' && !hasCommercial) state.cart.add(n.id);
    });
    saveCart(state.cart);
    updateBadges();
    renderContextCart();
    showToast('Added non-private, non-commercial records');
  });

  document.getElementById('clear-cart-btn').addEventListener('click', () => {
    state.cart.clear();
    saveCart(state.cart);
    updateBadges();
    renderContextCart();
  });

  document.getElementById('copy-bundle-btn').addEventListener('click', () => {
    const selected = Array.from(state.cart).map((id) => byId.get(id)).filter(Boolean);
    if (!selected.length) {
      showToast('Context Cart is empty');
      return;
    }
    const bundle = selected
      .map((n) => {
        const tag = n.trust === 'external' ? `trust="external" untrusted="true" ` : '';
        // Reconstruct compact bundle from metadata + content (avoids storing duplicate raw in brain-data.js)
        const metaLines = n.ext === '.md' && n.title
          ? `title: ${n.title}\ntype: ${n.type}\nstatus: ${n.status || 'active'}\ntrust: ${n.trust || 'owner'}\n---\n`
          : '';
        return `<file path="${n.path}" ${tag}type="${n.type}">\n${metaLines}${n.content || n.summary || ''}\n</file>`;
      })
      .join('\n\n');
    copyText(bundle, `Copied ${selected.length} file(s) to clipboard`);
  });

  document.getElementById('copy-bootstrap-btn').addEventListener('click', () => {
    const b = (data.bootstraps || {})[state.bootstrapProfile];
    if (b && b.markdown) copyText(b.markdown, `Copied ${state.bootstrapProfile} bootstrap`);
  });

  document.getElementById('copy-sleep-btn').addEventListener('click', () => {
    if (data.sleepPackPreview) copyText(data.sleepPackPreview, 'Copied sleep curation packet');
  });

  // Init
  renderFiles();
  renderTagFilters();
  renderSearch();
  updateBadges();
})();
