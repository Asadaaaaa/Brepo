(function (global) {
  'use strict';

  const FOLDER_COLORS = {
    sources: '#F59E0B',
    knowledge: '#34D399',
    'knowledge/entities': '#2DD4BF',
    'knowledge/projects': '#F472B6',
    'knowledge/facts': '#34D399',
    'knowledge/events': '#38BDF8',
    'knowledge/skills': '#FBBF24',
    'knowledge/guidance': '#F87171',
    'knowledge/decisions': '#22D3EE',
    'knowledge/notes': '#E4E4E7',
    'knowledge/notes/profile': '#E4E4E7',
    'knowledge/notes/projects': '#38BDF8',
    'knowledge/notes/memories': '#4ADE80',
    factory: '#FB923C',
    'factory/signals': '#F97316',
    'factory/proposals': '#C084FC',
    'factory/reviews': '#818CF8',
    'factory/receipts': '#64748B',
    agents: '#A78BFA'
  };

  const FALLBACK_PALETTE = [
    '#2DD4BF', '#FB923C', '#C084FC', '#4ADE80', '#F43F5E', '#818CF8', '#FACC15', '#22D3EE'
  ];

  const DEFAULT_SETTINGS = {
    showOrphans: true,
    showWeakLinks: false,
    showLineageLinks: true,
    showSupersedesLinks: true,
    showFactory: false,
    showSuperseded: false,
    showArrows: false,
    clusterByGroup: true,
    localDepth: 1,
    asOfDate: '',
    textFadeThreshold: 0.95,
    nodeSizeScale: 1.0,
    linkThickness: 1.0,
    centerForce: 0.12,
    repelForce: 2200,
    linkForce: 0.6,
    linkDistance: 135
  };

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function getNodeGroup(n) {
    if (n.plane === 'sources') return 'sources';
    if (n.plane === 'agents') return 'agents';
    const parts = String(n.path || '').split('/').filter(Boolean);
    if (parts[0] === 'knowledge' && parts.length >= 2) {
      return `knowledge/${parts[1]}`;
    }
    if (parts[0] === 'factory' && parts.length >= 2) {
      return `factory/${parts[1]}`;
    }
    return n.folder || n.plane || 'other';
  }

  function getGroupColor(group, idx) {
    if (FOLDER_COLORS[group]) return FOLDER_COLORS[group];
    const top = group.split('/')[0];
    if (FOLDER_COLORS[top]) return FOLDER_COLORS[top];
    return FALLBACK_PALETTE[idx % FALLBACK_PALETTE.length];
  }

  class BrainGraph {
    constructor(canvas, data, callbacks) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.callbacks = callbacks || {};
      this.filterPlane = 'all';
      this.filterGroup = null;
      this.searchQuery = '';
      this.localNodeId = null;
      this.settings = { ...DEFAULT_SETTINGS };

      this.hoveredId = null;
      this.selectedId = null;
      this.dragNode = null;
      this.isPanning = false;
      this.panStart = { x: 0, y: 0 };
      this.cam = { x: 0, y: 0, zoom: 1 };
      this.pinchDist = null;
      this.pointerMoved = false;
      this.alpha = 1.0;
      this.groups = [];
      this.groupMeta = new Map();

      this.resize();
      this.setData(data);
      this.bindEvents();
      this.loop();
    }

    setData(data) {
      const rawNodes = (data && data.nodes) || [];
      const rawLinks = (data && data.links) || [];
      const degreeMap = new Map();

      rawLinks.forEach((l) => {
        if (l.strength !== 'weak') {
          degreeMap.set(l.source, (degreeMap.get(l.source) || 0) + 1);
          degreeMap.set(l.target, (degreeMap.get(l.target) || 0) + 1);
        }
      });

      const groupCounts = new Map();
      rawNodes.forEach((n) => {
        const g = getNodeGroup(n);
        groupCounts.set(g, (groupCounts.get(g) || 0) + 1);
      });

      const groupNames = Array.from(groupCounts.keys()).sort((a, b) => groupCounts.get(b) - groupCounts.get(a));
      const clusterRingRadius = groupNames.length > 1 ? 280 : 0;
      this.groupMeta = new Map();
      this.groups = groupNames.map((name, idx) => {
        const angle = (idx / Math.max(1, groupNames.length)) * Math.PI * 2 - Math.PI / 2;
        const meta = {
          name,
          count: groupCounts.get(name),
          color: getGroupColor(name, idx),
          ax: Math.cos(angle) * clusterRingRadius,
          ay: Math.sin(angle) * clusterRingRadius
        };
        this.groupMeta.set(name, meta);
        return meta;
      });

      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      const perGroupIndex = new Map();
      this.nodes = rawNodes.map((n) => {
        const group = getNodeGroup(n);
        const gm = this.groupMeta.get(group);
        const gi = perGroupIndex.get(group) || 0;
        perGroupIndex.set(group, gi + 1);

        const angle = gi * goldenAngle;
        const radius = 32 * Math.sqrt(gi + 1);
        const degree = degreeMap.get(n.id) || 0;
        const baseR = n.pinned ? 6.0 : (n.plane === 'factory' ? 3.8 : 4.3);
        return {
          ...n,
          group,
          color: gm ? gm.color : '#E4E4E7',
          x: (gm ? gm.ax : 0) + Math.cos(angle) * radius,
          y: (gm ? gm.ay : 0) + Math.sin(angle) * radius,
          vx: 0,
          vy: 0,
          degree,
          baseR: baseR + Math.min(8.0, Math.sqrt(degree) * 1.45)
        };
      });

      this.nodeMap = new Map(this.nodes.map((n) => [n.id, n]));
      this.links = rawLinks
        .map((l) => ({
          ...l,
          a: this.nodeMap.get(l.source),
          b: this.nodeMap.get(l.target)
        }))
        .filter((l) => l.a && l.b);

      this.prewarmLayout(220);
      this.fitToScreen();
    }

    getGroups() {
      return this.groups.slice();
    }

    prewarmLayout(iterations) {
      this.alpha = 1.0;
      for (let i = 0; i < iterations; i++) {
        this.stepPhysics(true);
      }
      this.alpha = 0.06;
    }

    reheat(amount) {
      this.alpha = Math.max(this.alpha, amount || 0.45);
    }

    updateSettings(partial) {
      const forceKeys = ['centerForce', 'repelForce', 'linkForce', 'linkDistance', 'showWeakLinks', 'showLineageLinks', 'showSupersedesLinks', 'showFactory', 'showSuperseded', 'clusterByGroup'];
      const needsReheat = forceKeys.some((k) => partial[k] !== undefined && partial[k] !== this.settings[k]);
      this.settings = { ...this.settings, ...partial };
      if (needsReheat) this.reheat(0.6);
      if (partial.showFactory !== undefined || partial.showSuperseded !== undefined || partial.asOfDate !== undefined || partial.localDepth !== undefined) {
        this.fitToScreen();
      }
    }

    resetSettings() {
      this.settings = { ...DEFAULT_SETTINGS };
      this.reheat(0.65);
      this.fitToScreen();
      return { ...this.settings };
    }

    setFilter(plane) {
      this.filterPlane = plane;
      this.filterGroup = null;
      if (plane === 'factory') {
        this.settings.showFactory = true;
      }
      this.fitToScreen();
    }

    setGroupFilter(groupName) {
      this.filterGroup = this.filterGroup === groupName ? null : groupName;
      if (this.filterGroup && this.filterGroup.startsWith('factory/')) {
        this.settings.showFactory = true;
      }
      this.fitToScreen();
      return this.filterGroup;
    }

    setSearch(query) {
      this.searchQuery = String(query || '').trim().toLowerCase();
    }

    setLocalNode(nodeId) {
      this.localNodeId = nodeId || null;
      this.fitToScreen();
    }

    isLinkActive(l) {
      if (l.strength === 'strong') return true;
      if (l.strength === 'weak') return Boolean(this.settings.showWeakLinks);
      if (l.strength === 'lineage') return Boolean(this.settings.showLineageLinks);
      if (l.strength === 'supersedes') return Boolean(this.settings.showSupersedesLinks);
      return false;
    }

    getNeighbors(nodeId, maxDepth) {
      const depthLimit = Math.max(1, Number(maxDepth || 1));
      const visited = new Set([nodeId]);
      let frontier = [nodeId];
      for (let d = 0; d < depthLimit; d++) {
        const next = [];
        for (const curr of frontier) {
          for (const l of this.links) {
            if (!this.isLinkActive(l)) continue;
            if (l.a.id === curr && !visited.has(l.b.id)) {
              visited.add(l.b.id);
              next.push(l.b.id);
            } else if (l.b.id === curr && !visited.has(l.a.id)) {
              visited.add(l.a.id);
              next.push(l.a.id);
            }
          }
        }
        frontier = next;
        if (!frontier.length) break;
      }
      return visited;
    }

    getVisibleState() {
      const q = this.searchQuery;
      const localSet = this.localNodeId ? this.getNeighbors(this.localNodeId, this.settings.localDepth || 1) : null;
      const asOf = this.settings.asOfDate ? String(this.settings.asOfDate).slice(0, 10) : '';
      const baseVisible = new Set();

      for (const n of this.nodes) {
        if (this.filterPlane !== 'all' && n.plane !== this.filterPlane) continue;
        if (this.filterGroup && n.group !== this.filterGroup) continue;
        if (!this.settings.showFactory && n.plane === 'factory' && !(localSet && localSet.has(n.id))) continue;

        if (asOf && n.plane === 'knowledge') {
          if (global.BrepoSearch && !global.BrepoSearch.isVisibleAsOf(n, asOf)) continue;
        } else if (!this.settings.showSuperseded && (n.status === 'superseded' || n.status === 'retracted') && !(localSet && localSet.has(n.id))) {
          continue;
        }

        if (localSet && !localSet.has(n.id)) continue;
        if (q) {
          const hay = `${n.title} ${n.path} ${n.group} ${n.type} ${(n.tags || []).join(' ')}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        baseVisible.add(n.id);
      }

      if (!this.settings.showOrphans) {
        const connected = new Set();
        for (const l of this.links) {
          if (!this.isLinkActive(l)) continue;
          if (baseVisible.has(l.a.id) && baseVisible.has(l.b.id)) {
            connected.add(l.a.id);
            connected.add(l.b.id);
          }
        }
        return connected;
      }

      return baseVisible;
    }

    fitToScreen() {
      const visible = this.getVisibleState();
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      let count = 0;

      for (const n of this.nodes) {
        if (!visible.has(n.id)) continue;
        if (n.x < minX) minX = n.x;
        if (n.x > maxX) maxX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.y > maxY) maxY = n.y;
        count++;
      }

      if (!count) {
        this.cam = { x: 0, y: 0, zoom: 1 };
        return;
      }

      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const spanX = Math.max(180, maxX - minX + 160);
      const spanY = Math.max(180, maxY - minY + 160);
      const padW = Math.max(240, (this.width || 800) - 80);
      const padH = Math.max(240, (this.height || 600) - 110);
      const zoom = clamp(Math.min(padW / spanX, padH / spanY), 0.25, 1.35);

      this.cam = { x: -cx, y: -cy, zoom };
    }

    resetView() {
      this.fitToScreen();
    }

    resize() {
      const rect = this.canvas.parentElement.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = Math.max(300, rect.width);
      this.height = Math.max(300, rect.height);
      this.canvas.width = this.width * dpr;
      this.canvas.height = this.height * dpr;
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    screenToWorld(sx, sy) {
      return {
        x: (sx - this.width / 2) / this.cam.zoom - this.cam.x,
        y: (sy - this.height / 2) / this.cam.zoom - this.cam.y
      };
    }

    worldToScreen(wx, wy) {
      return {
        x: (wx + this.cam.x) * this.cam.zoom + this.width / 2,
        y: (wy + this.cam.y) * this.cam.zoom + this.height / 2
      };
    }

    zoomAt(sx, sy, factor) {
      const prevZoom = this.cam.zoom;
      const nextZoom = clamp(prevZoom * factor, 0.2, 4.0);
      if (nextZoom === prevZoom) return;
      const wx = (sx - this.width / 2) / prevZoom - this.cam.x;
      const wy = (sy - this.height / 2) / prevZoom - this.cam.y;
      this.cam.zoom = nextZoom;
      this.cam.x = (sx - this.width / 2) / nextZoom - wx;
      this.cam.y = (sy - this.height / 2) / nextZoom - wy;
    }

    getNodeRadius(n) {
      return n.baseR * this.settings.nodeSizeScale;
    }

    findNodeAt(sx, sy, hitRadius) {
      const visible = this.getVisibleState();
      const w = this.screenToWorld(sx, sy);
      const rLimit = (hitRadius || 14) / this.cam.zoom;
      for (let i = this.nodes.length - 1; i >= 0; i--) {
        const n = this.nodes[i];
        if (!visible.has(n.id)) continue;
        const dx = n.x - w.x;
        const dy = n.y - w.y;
        const r = this.getNodeRadius(n) + rLimit;
        if (dx * dx + dy * dy <= r * r) return n;
      }
      return null;
    }

    stepPhysics(isPrewarm) {
      if (!isPrewarm && !this.dragNode && this.alpha < 0.004) return;

      const nodes = this.nodes;
      const len = nodes.length;
      const alpha = this.alpha;
      const centerK = this.settings.centerForce * 0.008;
      const clusterK = this.settings.clusterByGroup ? 0.016 : 0;
      const repelK = this.settings.repelForce;
      const linkK = this.settings.linkForce;
      const baseDist = this.settings.linkDistance;

      for (let i = 0; i < len; i++) {
        const a = nodes[i];
        if (clusterK > 0) {
          const gm = this.groupMeta.get(a.group);
          if (gm) {
            a.vx += (gm.ax - a.x) * clusterK * alpha;
            a.vy += (gm.ay - a.y) * clusterK * alpha;
          }
        }
        a.vx -= a.x * centerK * alpha;
        a.vy -= a.y * centerK * alpha;

        const ra = this.getNodeRadius(a);
        for (let j = i + 1; j < len; j++) {
          const b = nodes[j];
          const dx = b.x - a.x || 0.1;
          const dy = b.y - a.y || 0.1;
          const distSq = dx * dx + dy * dy + 40;
          const dist = Math.sqrt(distSq);

          const force = (repelK / distSq) * alpha;
          let fx = (dx / dist) * force;
          let fy = (dy / dist) * force;

          const minSep = ra + this.getNodeRadius(b) + 18;
          if (dist < minSep) {
            const push = (minSep - dist) * 0.18;
            fx += (dx / dist) * push;
            fy += (dy / dist) * push;
          }

          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      for (const l of this.links) {
        if (!this.isLinkActive(l)) continue;
        const dx = l.b.x - l.a.x;
        const dy = l.b.y - l.a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const sameGroup = l.a.group === l.b.group;
        const target = l.strength === 'strong' || l.strength === 'supersedes'
          ? (sameGroup ? baseDist * 0.78 : baseDist * 1.45)
          : (l.strength === 'lineage' ? baseDist * 1.25 : baseDist * 2.0);
        const hubDamp = 1 / Math.sqrt(Math.max(1, Math.min(l.a.degree || 1, l.b.degree || 1)));
        const groupScale = sameGroup ? 1.0 : 0.45;
        const baseK = l.strength === 'strong' ? 0.022 : (l.strength === 'lineage' || l.strength === 'supersedes' ? 0.015 : 0.0025);
        const k = baseK * linkK * hubDamp * groupScale * alpha;
        const f = (dist - target) * k;
        const fx = (dx / dist) * f;
        const fy = (dy / dist) * f;
        l.a.vx += fx;
        l.a.vy += fy;
        l.b.vx -= fx;
        l.b.vy -= fy;
      }

      const maxSpeed = 18;
      for (const n of nodes) {
        if (this.dragNode === n) {
          n.vx = 0;
          n.vy = 0;
          continue;
        }
        n.vx *= 0.82;
        n.vy *= 0.82;
        const speed = Math.hypot(n.vx, n.vy);
        if (speed > maxSpeed) {
          n.vx = (n.vx / speed) * maxSpeed;
          n.vy = (n.vy / speed) * maxSpeed;
        }
        n.x += n.vx;
        n.y += n.vy;
      }

      this.alpha = isPrewarm ? Math.max(0.05, this.alpha * 0.992) : Math.max(0, this.alpha * 0.985);
    }

    draw() {
      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.width, this.height);
      ctx.save();
      ctx.translate(this.width / 2, this.height / 2);
      ctx.scale(this.cam.zoom, this.cam.zoom);
      ctx.translate(this.cam.x, this.cam.y);

      const visible = this.getVisibleState();
      const focusId = this.hoveredId || this.selectedId || this.localNodeId;
      const neighbors = focusId && visible.has(focusId) ? this.getNeighbors(focusId, 1) : null;
      const thick = this.settings.linkThickness;

      // Subtle cluster halos
      if (this.settings.clusterByGroup && !this.localNodeId && !this.filterGroup) {
        const centroids = new Map();
        for (const n of this.nodes) {
          if (!visible.has(n.id)) continue;
          let c = centroids.get(n.group);
          if (!c) { c = { sx: 0, sy: 0, count: 0, color: n.color, pts: [] }; centroids.set(n.group, c); }
          c.sx += n.x; c.sy += n.y; c.count++; c.pts.push(n);
        }
        centroids.forEach((c, name) => {
          if (c.count < 2) return;
          const cx = c.sx / c.count;
          const cy = c.sy / c.count;
          let maxD = 40;
          for (const p of c.pts) {
            const d = Math.hypot(p.x - cx, p.y - cy);
            if (d > maxD) maxD = d;
          }
          ctx.save();
          ctx.globalAlpha = neighbors ? 0.025 : 0.05;
          ctx.beginPath();
          ctx.arc(cx, cy, maxD + 26, 0, Math.PI * 2);
          ctx.fillStyle = c.color;
          ctx.fill();
          ctx.globalAlpha = neighbors ? 0.14 : 0.42;
          ctx.font = `600 ${10 / clamp(this.cam.zoom, 0.55, 1.2)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillStyle = c.color;
          ctx.fillText(name.toUpperCase(), cx, cy - maxD - 10);
          ctx.restore();
        });
      }

      // Draw edges
      for (const l of this.links) {
        if (!this.isLinkActive(l)) continue;
        if (!visible.has(l.a.id) || !visible.has(l.b.id)) continue;
        const isHighlighted = focusId && (l.a.id === focusId || l.b.id === focusId);
        const active = !neighbors || isHighlighted;

        ctx.save();
        ctx.beginPath();
        if (l.strength === 'supersedes') {
          ctx.setLineDash([4 / this.cam.zoom, 4 / this.cam.zoom]);
        }
        ctx.moveTo(l.a.x, l.a.y);
        ctx.lineTo(l.b.x, l.b.y);

        if (isHighlighted) {
          ctx.strokeStyle = l.strength === 'supersedes' ? '#FBBF24' : '#10B981';
          ctx.globalAlpha = 0.9;
          ctx.lineWidth = (1.5 * thick) / this.cam.zoom;
        } else if (l.strength === 'lineage') {
          ctx.strokeStyle = '#F59E0B';
          ctx.globalAlpha = active ? 0.42 : 0.05;
          ctx.lineWidth = (1.0 * thick) / this.cam.zoom;
        } else if (l.strength === 'supersedes') {
          ctx.strokeStyle = '#FBBF24';
          ctx.globalAlpha = active ? 0.65 : 0.05;
          ctx.lineWidth = (1.2 * thick) / this.cam.zoom;
        } else {
          ctx.strokeStyle = l.strength === 'strong' ? '#3F3F46' : '#27272A';
          ctx.globalAlpha = active ? (l.strength === 'strong' ? 0.55 : 0.22) : 0.05;
          ctx.lineWidth = ((l.strength === 'strong' ? 1.0 : 0.6) * thick) / this.cam.zoom;
        }
        ctx.stroke();
        ctx.restore();

        if (this.settings.showArrows && (active || !neighbors)) {
          const dx = l.b.x - l.a.x;
          const dy = l.b.y - l.a.y;
          const dist = Math.hypot(dx, dy);
          const targetR = this.getNodeRadius(l.b);
          if (dist > targetR + 6) {
            const ux = dx / dist;
            const uy = dy / dist;
            const tipX = l.b.x - ux * (targetR + 2);
            const tipY = l.b.y - uy * (targetR + 2);
            const arrowLen = Math.min(7 / Math.max(0.6, this.cam.zoom), 7);
            const angle = Math.atan2(uy, ux);
            ctx.beginPath();
            ctx.moveTo(tipX, tipY);
            ctx.lineTo(tipX - arrowLen * Math.cos(angle - 0.42), tipY - arrowLen * Math.sin(angle - 0.42));
            ctx.lineTo(tipX - arrowLen * Math.cos(angle + 0.42), tipY - arrowLen * Math.sin(angle + 0.42));
            ctx.closePath();
            ctx.fillStyle = isHighlighted ? '#10B981' : '#52525B';
            ctx.globalAlpha = isHighlighted ? 0.9 : 0.45;
            ctx.fill();
          }
        }
      }

      // Draw nodes
      for (const n of this.nodes) {
        if (!visible.has(n.id)) continue;
        const active = !neighbors || neighbors.has(n.id);
        const isFocused = n.id === this.selectedId || n.id === this.hoveredId || n.id === this.localNodeId;
        const isHist = n.status === 'superseded' || n.status === 'retracted';
        const r = this.getNodeRadius(n);

        if (isFocused) {
          ctx.globalAlpha = 0.22;
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + 5 / this.cam.zoom, 0, Math.PI * 2);
          ctx.fillStyle = '#10B981';
          ctx.fill();
        }

        ctx.globalAlpha = active ? (isHist ? 0.5 : 1) : 0.12;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = n.color;
        ctx.fill();

        if (isFocused) {
          ctx.strokeStyle = '#10B981';
          ctx.lineWidth = 2 / this.cam.zoom;
          ctx.stroke();
        } else if (isHist) {
          ctx.strokeStyle = '#FBBF24';
          ctx.lineWidth = 1.2 / this.cam.zoom;
          ctx.stroke();
        }
      }

      // Labels with zoom-fade + collision culling
      const fadeThreshold = this.settings.textFadeThreshold;
      const baseLabelAlpha = clamp((this.cam.zoom - (fadeThreshold - 0.35)) / 0.45, 0, 1);
      const fontSize = 11 / clamp(this.cam.zoom, 0.75, 1.35);
      ctx.font = `${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      const labelCandidates = this.nodes
        .filter((n) => visible.has(n.id))
        .sort((a, b) => {
          const af = a.id === focusId ? 2 : (neighbors && neighbors.has(a.id) ? 1 : 0);
          const bf = b.id === focusId ? 2 : (neighbors && neighbors.has(b.id) ? 1 : 0);
          if (af !== bf) return bf - af;
          return (b.degree || 0) - (a.degree || 0);
        });

      const placedBoxes = [];
      for (const n of labelCandidates) {
        const active = !neighbors || neighbors.has(n.id);
        const isFocused = n.id === this.selectedId || n.id === this.hoveredId || n.id === this.localNodeId;
        const isHub = (n.degree || 0) >= 5;
        const labelAlpha = isFocused || (neighbors && active)
          ? 1
          : active
            ? (isHub ? Math.max(baseLabelAlpha, 0.55) : baseLabelAlpha)
            : baseLabelAlpha * 0.14;

        if (labelAlpha <= 0.05) continue;

        const r = this.getNodeRadius(n);
        const sp = this.worldToScreen(n.x, n.y + r + 4 / clamp(this.cam.zoom, 0.8, 1.4));
        const textW = Math.min(140, n.title.length * 6.2) + 8;
        const textH = 14;
        const box = { x1: sp.x - textW / 2, y1: sp.y, x2: sp.x + textW / 2, y2: sp.y + textH };

        if (!isFocused) {
          let overlaps = false;
          for (const b of placedBoxes) {
            if (!(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)) {
              overlaps = true;
              break;
            }
          }
          if (overlaps) continue;
        }

        placedBoxes.push(box);
        ctx.globalAlpha = labelAlpha;
        ctx.fillStyle = isFocused ? '#FFFFFF' : active ? '#E4E4E7' : '#71717A';
        ctx.fillText(n.title, n.x, n.y + r + 4 / clamp(this.cam.zoom, 0.8, 1.4));
      }

      ctx.restore();
    }

    loop() {
      this.stepPhysics(false);
      this.draw();
      this.raf = requestAnimationFrame(() => this.loop());
    }

    bindEvents() {
      window.addEventListener('resize', () => this.resize());

      const getPos = (e) => {
        const rect = this.canvas.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
      };

      this.canvas.addEventListener('mousedown', (e) => {
        const p = getPos(e);
        this.pointerMoved = false;
        const hit = this.findNodeAt(p.x, p.y, 12);
        if (hit) {
          this.dragNode = hit;
          this.reheat(0.35);
        } else {
          this.isPanning = true;
          this.panStart = { x: p.x, y: p.y };
        }
      });

      window.addEventListener('mousemove', (e) => {
        const p = getPos(e);
        if (this.dragNode) {
          this.pointerMoved = true;
          const w = this.screenToWorld(p.x, p.y);
          this.dragNode.x = w.x;
          this.dragNode.y = w.y;
          this.reheat(0.25);
          return;
        }
        if (this.isPanning) {
          this.pointerMoved = true;
          this.cam.x += (p.x - this.panStart.x) / this.cam.zoom;
          this.cam.y += (p.y - this.panStart.y) / this.cam.zoom;
          this.panStart = { x: p.x, y: p.y };
          return;
        }
        const hit = this.findNodeAt(p.x, p.y, 10);
        this.hoveredId = hit ? hit.id : null;
        this.canvas.style.cursor = hit ? 'pointer' : 'grab';
      });

      window.addEventListener('mouseup', () => {
        if (!this.pointerMoved && this.dragNode && this.callbacks.onSelect) {
          this.selectedId = this.dragNode.id;
          this.callbacks.onSelect(this.dragNode);
        } else if (!this.pointerMoved && this.isPanning) {
          this.selectedId = null;
        }
        this.dragNode = null;
        this.isPanning = false;
      });

      this.canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const p = getPos(e);
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        this.zoomAt(p.x, p.y, factor);
      }, { passive: false });

      this.canvas.addEventListener('touchstart', (e) => {
        this.pointerMoved = false;
        if (e.touches.length === 1) {
          const rect = this.canvas.getBoundingClientRect();
          const p = { x: e.touches[0].clientX - rect.left, y: e.touches[0].clientY - rect.top };
          const hit = this.findNodeAt(p.x, p.y, 24);
          if (hit) {
            this.dragNode = hit;
            this.reheat(0.35);
          } else {
            this.isPanning = true;
            this.panStart = p;
          }
        } else if (e.touches.length === 2) {
          this.dragNode = null;
          this.isPanning = false;
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          this.pinchDist = Math.hypot(dx, dy);
        }
      }, { passive: true });

      this.canvas.addEventListener('touchmove', (e) => {
        if (e.touches.length === 1) {
          const rect = this.canvas.getBoundingClientRect();
          const p = { x: e.touches[0].clientX - rect.left, y: e.touches[0].clientY - rect.top };
          this.pointerMoved = true;
          if (this.dragNode) {
            const w = this.screenToWorld(p.x, p.y);
            this.dragNode.x = w.x;
            this.dragNode.y = w.y;
            this.reheat(0.25);
          } else if (this.isPanning) {
            this.cam.x += (p.x - this.panStart.x) / this.cam.zoom;
            this.cam.y += (p.y - this.panStart.y) / this.cam.zoom;
            this.panStart = p;
          }
        } else if (e.touches.length === 2 && this.pinchDist) {
          e.preventDefault();
          const rect = this.canvas.getBoundingClientRect();
          const cx = ((e.touches[0].clientX + e.touches[1].clientX) / 2) - rect.left;
          const cy = ((e.touches[0].clientY + e.touches[1].clientY) / 2) - rect.top;
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          const dist = Math.hypot(dx, dy);
          this.zoomAt(cx, cy, dist / this.pinchDist);
          this.pinchDist = dist;
        }
      }, { passive: false });

      this.canvas.addEventListener('touchend', () => {
        if (!this.pointerMoved && this.dragNode && this.callbacks.onSelect) {
          this.selectedId = this.dragNode.id;
          this.callbacks.onSelect(this.dragNode);
        }
        this.dragNode = null;
        this.isPanning = false;
        this.pinchDist = null;
      });
    }
  }

  global.BrainGraph = BrainGraph;
  global.BREPO_FOLDER_COLORS = FOLDER_COLORS;
  global.BREPO_GRAPH_DEFAULTS = DEFAULT_SETTINGS;
})(window);
