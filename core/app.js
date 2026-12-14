(function () {
  'use strict';

  const data = window.BRAIN_DATA || { nodes: [], links: [], stats: {} };
  const nodes = data.nodes || [];
  const links = data.links || [];
  const colors = window.BREPO_FOLDER_COLORS || {};

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const bySlug = new Map();
  nodes.forEach((n) => {
    if (!bySlug.has(n.slug.toLowerCase())) bySlug.set(n.slug.toLowerCase(), n);
  });

  function resolveNode(ref) {
    const clean = String(ref || '').replace(/^\//, '').toLowerCase();
    return nodes.find((n) => n.id.toLowerCase() === clean || n.path.toLowerCase() === clean) || bySlug.get(clean) || null;
  }

  // Safe localStorage wrapper for file://
  const CART_KEY = 'brepo_context_cart';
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

  const state = {
    tab: 'brain',
    prevTab: 'brain',
    activeNode: null,
    activeTag: null,
    cart: loadCart()
  };

  // DOM refs
  const navBtns = document.querySelectorAll('.nav-btn');
  const views = document.querySelectorAll('.view');
  const statsPill = document.getElementById('stats-pill');
  const cartBadge = document.getElementById('cart-badge');
  const toastEl = document.getElementById('toast');

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.add('hidden'), 2200);
  }

  function updateCartBadge() {
    const count = state.cart.size;
    cartBadge.textContent = String(count);
    cartBadge.classList.toggle('hidden', count === 0);
  }

  function switchTab(tabName) {
    if (tabName !== 'reader') state.prevTab = tabName;
    state.tab = tabName;
    views.forEach((v) => v.classList.toggle('active', v.id === `view-${tabName}`));
    navBtns.forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
    if (tabName === 'brain' && graph) graph.resize();
    if (tabName === 'insights' && insights) insights.render();
    if (tabName === 'context') renderContextCart();
  }

  navBtns.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Stats
  statsPill.textContent = `${nodes.length}`;
  document.getElementById('files-count').textContent = `${nodes.length} files`;

  // Graph
  const canvas = document.getElementById('brain-canvas');
  const graph = new window.BrainGraph(canvas, data, {
    onSelect: (node) => openNode(node.id)
  });

  // Insights (Spider, Charts, Skills, Achievements, Finance)
  const insightsEl = document.getElementById('insights-content');
  const insights = insightsEl && window.BrepoInsights
    ? new window.BrepoInsights(insightsEl, data, {
        onOpenId: (id) => openNode(id),
        onOpenRef: (ref) => {
          const target = resolveNode(ref);
          if (target) openNode(target.id);
        }
      })
    : null;
  window.addEventListener('resize', () => {
    if (state.tab === 'insights' && insights) insights.render();
  });

  document.getElementById('reset-graph-btn').addEventListener('click', () => graph.resetView());

  // Obsidian-style Graph Controls
  const GRAPH_SETTINGS_KEY = 'brepo_graph_settings_v4';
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
    ['opt-link-dist', 'val-link-dist', 'linkDistance', 0]
  ];

  function syncGraphControlsUI(s) {
    document.getElementById('opt-orphans').checked = !!s.showOrphans;
    document.getElementById('opt-weak-links').checked = !!s.showWeakLinks;
    document.getElementById('opt-cluster-groups').checked = s.clusterByGroup !== false;
    document.getElementById('opt-arrows').checked = !!s.showArrows;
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
  if (savedGraphSettings) {
    graph.updateSettings(savedGraphSettings);
  }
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

  document.getElementById('opt-orphans').addEventListener('change', (e) => {
    graph.updateSettings({ showOrphans: e.target.checked });
    saveGraphSettings(graph.settings);
  });

  document.getElementById('opt-weak-links').addEventListener('change', (e) => {
    graph.updateSettings({ showWeakLinks: e.target.checked });
    saveGraphSettings(graph.settings);
  });

  document.getElementById('opt-cluster-groups').addEventListener('change', (e) => {
    graph.updateSettings({ clusterByGroup: e.target.checked });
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
        renderGraphGroups();
      });
      graphGroupsList.appendChild(btn);
    });
  }
  renderGraphGroups();

  document.getElementById('opt-arrows').addEventListener('change', (e) => {
    graph.updateSettings({ showArrows: e.target.checked });
    saveGraphSettings(graph.settings);
  });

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

  // Category Pills
  const categoryPills = document.getElementById('category-pills');
  const folders = ['all', 'profile', 'memories', 'agents', 'skills', 'rules', 'inbox'];
  folders.forEach((f) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pill' + (f === 'all' ? ' active' : '');
    btn.innerHTML = f === 'all'
      ? 'All'
      : `<span class="dot" style="background:${colors[f] || '#E4E4E7'}"></span>${f}`;
    btn.addEventListener('click', () => {
      categoryPills.querySelectorAll('.pill').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      graph.setFilter(f);
    });
    categoryPills.appendChild(btn);
  });

  // Recursive folder tree builder (supports arbitrary sub-sub-folders)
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
      if (depth < 1) details.open = true;

      const summary = document.createElement('summary');
      summary.className = isDesktop ? 'tree-folder-head' : 'folder-title folder-summary';
      const dotColor = colors[sub.path] || colors[sub.path.split('/')[0]] || '#A1A1AA';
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
          ${n.sensitivity === 'private' ? '<span class="tag-badge tag-private">private</span>' : ''}
        `;
        row.addEventListener('click', () => openNode(n.id));
        frag.appendChild(row);
      }
    });

    return frag;
  }

  // Render Files & Desktop Sidebar Tree
  function renderFiles() {
    const filesList = document.getElementById('files-list');
    const desktopTree = document.getElementById('desktop-tree');
    filesList.innerHTML = '';
    desktopTree.innerHTML = '';

    const rootOrder = ['profile', 'memories', 'agents', 'skills', 'rules', 'inbox'];
    rootOrder.forEach((folder) => {
      const group = nodes.filter((n) => n.folder === folder);
      if (!group.length) return;

      const tree = buildFolderTree(group);
      const topBranch = tree.folders.get(folder);
      if (!topBranch) return;

      const mobileWrap = document.createElement('div');
      mobileWrap.className = 'folder-group';
      const mobileHolder = { folders: new Map([[folder, topBranch]]), files: [] };
      mobileWrap.appendChild(renderTreeBranch(mobileHolder, 0, false));
      filesList.appendChild(mobileWrap);

      const desktopWrap = document.createElement('div');
      desktopWrap.className = 'folder-group';
      desktopWrap.appendChild(renderTreeBranch(mobileHolder, 0, true));
      desktopTree.appendChild(desktopWrap);
    });
  }

  // Reader & Inspector
  function openNode(nodeId) {
    const node = byId.get(nodeId);
    if (!node) return;
    state.activeNode = node;
    document.querySelectorAll('[data-tree-node-id]').forEach((el) => {
      el.classList.toggle('active', el.dataset.treeNodeId === node.id);
    });
    graphLocalBtn.classList.remove('hidden');
    if (localGraphActive) {
      graph.setLocalNode(node.id);
    }

    document.getElementById('reader-path').textContent = node.path;
    const bodyEl = document.getElementById('reader-body');

    if (node.ext === '.md') {
      bodyEl.innerHTML = window.BrepoParser.renderMarkdown(node.content, resolveNode);
      bodyEl.querySelectorAll('.wikilink[data-node-id]').forEach((el) => {
        el.addEventListener('click', () => openNode(el.dataset.nodeId));
      });
    } else if (node.ext === '.json') {
      bodyEl.innerHTML = `<h1>${window.BrepoParser.escapeHtml(node.title)}</h1>` + window.BrepoParser.renderJSON(node.content);
    } else if (node.ext === '.html') {
      bodyEl.innerHTML = `<h1>${window.BrepoParser.escapeHtml(node.title)}</h1>` + window.BrepoParser.renderHTMLFrame(node.path);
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
    const inCart = state.cart.has(state.activeNode.id);
    btn.textContent = inCart ? '✓ In Context' : '+ Context';
  }

  document.getElementById('reader-back-btn').addEventListener('click', () => {
    switchTab(state.prevTab || 'brain');
  });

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
    const backlinks = links
      .filter((l) => l.target === node.id && l.strength === 'strong')
      .map((l) => byId.get(l.source))
      .filter(Boolean);

    const tagsHtml = node.tags.length
      ? node.tags.map((t) => `<span class="tag-badge">#${window.BrepoParser.escapeHtml(t)}</span>`).join(' ')
      : '<span class="muted">None</span>';

    const backlinksHtml = backlinks.length
      ? backlinks.map((b) => `<div class="tree-item" data-id="${window.BrepoParser.escapeHtml(b.id)}">↗ ${window.BrepoParser.escapeHtml(b.title)}</div>`).join('')
      : '<div class="muted">No backlinks</div>';

    el.innerHTML = `
      <div class="meta-block">
        <div class="meta-label">Title</div>
        <div>${window.BrepoParser.escapeHtml(node.title)}</div>
      </div>
      <div class="meta-block">
        <div class="meta-label">Sensitivity</div>
        <span class="tag-badge ${node.sensitivity === 'private' ? 'tag-private' : ''}">${window.BrepoParser.escapeHtml(node.sensitivity)}</span>
      </div>
      <div class="meta-block">
        <div class="meta-label">Updated</div>
        <div class="mono">${window.BrepoParser.escapeHtml(node.updated)}</div>
      </div>
      <div class="meta-block">
        <div class="meta-label">Tags</div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;">${tagsHtml}</div>
      </div>
      <div class="meta-block">
        <div class="meta-label">Backlinks (${backlinks.length})</div>
        <div>${backlinksHtml}</div>
      </div>
    `;

    el.querySelectorAll('.tree-item[data-id]').forEach((item) => {
      item.addEventListener('click', () => openNode(item.dataset.id));
    });
  }

  // Search
  const searchInput = document.getElementById('search-input');
  const tagFiltersEl = document.getElementById('tag-filters');
  const searchResultsEl = document.getElementById('search-results');

  function renderTagFilters() {
    const allTags = Array.from(new Set(nodes.flatMap((n) => n.tags))).sort();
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
    const q = searchInput.value.trim().toLowerCase();
    const matches = nodes.filter((n) => {
      if (state.activeTag && !n.tags.includes(state.activeTag)) return false;
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.path.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q)) ||
        (n.raw && n.raw.toLowerCase().includes(q))
      );
    });

    searchResultsEl.innerHTML = '';
    if (!matches.length) {
      searchResultsEl.innerHTML = '<div class="muted" style="padding:12px;">No matching notes.</div>';
      return;
    }

    matches.forEach((n) => {
      const row = document.createElement('div');
      row.className = 'file-row';
      row.innerHTML = `
        <div class="file-row-main">
          <div class="file-row-title truncate">${window.BrepoParser.escapeHtml(n.title)}</div>
          <div class="file-row-sub mono truncate">${window.BrepoParser.escapeHtml(n.path)}</div>
        </div>
        <span class="tag-badge">${window.BrepoParser.escapeHtml(n.folder)}</span>
      `;
      row.addEventListener('click', () => openNode(n.id));
      searchResultsEl.appendChild(row);
    });
  }

  searchInput.addEventListener('input', renderSearch);

  // Context Cart
  function toggleCart(id) {
    if (state.cart.has(id)) state.cart.delete(id);
    else state.cart.add(id);
    saveCart(state.cart);
    updateCartBadge();
    if (state.tab === 'context') renderContextCart();
  }

  function renderContextCart() {
    const list = document.getElementById('context-list');
    list.innerHTML = '';
    nodes.forEach((n) => {
      const checked = state.cart.has(n.id);
      const row = document.createElement('div');
      row.className = 'file-row';
      row.innerHTML = `
        <div class="file-row-main">
          <div class="file-row-title truncate">${window.BrepoParser.escapeHtml(n.title)}</div>
          <div class="file-row-sub mono truncate">${window.BrepoParser.escapeHtml(n.path)}</div>
        </div>
        ${n.sensitivity === 'private' ? '<span class="tag-badge tag-private">private</span>' : ''}
        <input type="checkbox" ${checked ? 'checked' : ''} aria-label="Include ${window.BrepoParser.escapeHtml(n.title)}" />
      `;
      row.addEventListener('click', (e) => {
        if (e.target.tagName !== 'INPUT') {
          toggleCart(n.id);
        }
      });
      row.querySelector('input').addEventListener('change', () => toggleCart(n.id));
      list.appendChild(row);
    });
  }

  document.getElementById('bulk-add-btn').addEventListener('click', () => {
    nodes.forEach((n) => {
      if (n.sensitivity !== 'private') state.cart.add(n.id);
    });
    saveCart(state.cart);
    updateCartBadge();
    renderContextCart();
    showToast('Added all non-private files');
  });

  document.getElementById('clear-cart-btn').addEventListener('click', () => {
    state.cart.clear();
    saveCart(state.cart);
    updateCartBadge();
    renderContextCart();
  });

  document.getElementById('copy-bundle-btn').addEventListener('click', async () => {
    const selected = Array.from(state.cart).map((id) => byId.get(id)).filter(Boolean);
    if (!selected.length) {
      showToast('Context Cart is empty');
      return;
    }
    const bundle = selected
      .map((n) => `<file path="${n.path}">\n${n.raw || n.content}\n</file>`)
      .join('\n\n');

    try {
      await navigator.clipboard.writeText(bundle);
      showToast(`Copied ${selected.length} files to clipboard`);
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = bundle;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast(`Copied ${selected.length} files to clipboard`);
    }
  });

  // Init
  renderFiles();
  renderTagFilters();
  renderSearch();
  updateCartBadge();
})();
