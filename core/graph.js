(function (global) {
  'use strict';

  const FOLDER_COLORS = {
    profile: '#E4E4E7',
    memories: '#34D399',
    agents: '#A78BFA',
    skills: '#FBBF24',
    rules: '#F87171',
    inbox: '#60A5FA'
  };

  const DEFAULT_SETTINGS = {
    showOrphans: true,
    showWeakLinks: false,
    showArrows: false,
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

  class BrainGraph {
    constructor(canvas, data, callbacks) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.callbacks = callbacks || {};
      this.filterFolder = 'all';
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

      this.resize();
      this.setData(data);
      this.bindEvents();
      this.loop();
    }

    setData(data) {
      const rawNodes = (data && data.nodes) || [];
      const rawLinks = (data && data.links) || [];
      const degreeMap = new Map();

      // Compute degree primarily from strong links so real hubs stand out
      rawLinks.forEach((l) => {
        if (l.strength === 'strong') {
          degreeMap.set(l.source, (degreeMap.get(l.source) || 0) + 1);
          degreeMap.set(l.target, (degreeMap.get(l.target) || 0) + 1);
        }
      });

      // Deterministic golden-angle phyllotaxis initial spread (prevents overlapping clumps)
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      const spacing = 55;
      this.nodes = rawNodes.map((n, i) => {
        const angle = i * goldenAngle;
        const radius = spacing * Math.sqrt(i + 1);
        const degree = degreeMap.get(n.id) || 0;
        const baseR = n.folder === 'profile' ? 5.5 : 4.0;
        return {
          ...n,
          x: Math.cos(angle) * radius,
          y: Math.sin(angle) * radius,
          vx: 0,
          vy: 0,
          degree,
          baseR: baseR + Math.min(8.5, Math.sqrt(degree) * 1.55)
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

      // Pre-warm physics synchronously so the very first rendered frame is already settled & neat
      this.prewarmLayout(220);
      this.fitToScreen();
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
      const forceKeys = ['centerForce', 'repelForce', 'linkForce', 'linkDistance', 'showWeakLinks'];
      const needsReheat = forceKeys.some((k) => partial[k] !== undefined && partial[k] !== this.settings[k]);
      this.settings = { ...this.settings, ...partial };
      if (needsReheat) this.reheat(0.55);
    }

    resetSettings() {
      this.settings = { ...DEFAULT_SETTINGS };
      this.reheat(0.65);
      return { ...this.settings };
    }

    setFilter(folder) {
      this.filterFolder = folder;
      this.fitToScreen();
    }

    setSearch(query) {
      this.searchQuery = String(query || '').trim().toLowerCase();
    }

    setLocalNode(nodeId) {
      this.localNodeId = nodeId || null;
      this.fitToScreen();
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
      const spanX = Math.max(180, maxX - minX + 140);
      const spanY = Math.max(180, maxY - minY + 140);
      const padW = Math.max(240, (this.width || 800) - 80);
      const padH = Math.max(240, (this.height || 600) - 110);
      const zoom = clamp(Math.min(padW / spanX, padH / spanY), 0.28, 1.35);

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

    isLinkActive(l) {
      return l.strength === 'strong' || this.settings.showWeakLinks;
    }

    getNeighbors(nodeId) {
      const set = new Set([nodeId]);
      for (const l of this.links) {
        if (!this.isLinkActive(l)) continue;
        if (l.a.id === nodeId) set.add(l.b.id);
        if (l.b.id === nodeId) set.add(l.a.id);
      }
      return set;
    }

    getVisibleState() {
      const q = this.searchQuery;
      const localSet = this.localNodeId ? this.getNeighbors(this.localNodeId) : null;
      const baseVisible = new Set();

      for (const n of this.nodes) {
        if (this.filterFolder !== 'all' && n.folder !== this.filterFolder) continue;
        if (localSet && !localSet.has(n.id)) continue;
        if (q) {
          const hay = `${n.title} ${n.path} ${(n.tags || []).join(' ')}`.toLowerCase();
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
      const repelK = this.settings.repelForce;
      const linkK = this.settings.linkForce;
      const baseDist = this.settings.linkDistance;

      for (let i = 0; i < len; i++) {
        const a = nodes[i];
        a.vx -= a.x * centerK * alpha;
        a.vy -= a.y * centerK * alpha;

        const ra = this.getNodeRadius(a);
        for (let j = i + 1; j < len; j++) {
          const b = nodes[j];
          const dx = b.x - a.x || 0.1;
          const dy = b.y - a.y || 0.1;
          const distSq = dx * dx + dy * dy + 40;
          const dist = Math.sqrt(distSq);

          // Repulsion (Barnes-Hut-like falloff)
          const force = (repelK / distSq) * alpha;
          let fx = (dx / dist) * force;
          let fy = (dy / dist) * force;

          // Hard collision avoidance so nodes never stack on top of each other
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
        const target = l.strength === 'strong' ? baseDist : baseDist * 1.85;
        // Scale down spring pull on high-degree hubs so hubs don't collapse neighbors into a knot
        const hubDamp = 1 / Math.sqrt(Math.max(1, Math.min(l.a.degree || 1, l.b.degree || 1)));
        const k = (l.strength === 'strong' ? 0.022 : 0.0025) * linkK * hubDamp * alpha;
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

      // Cool simulation energy gradually so the layout settles cleanly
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
      const neighbors = focusId && visible.has(focusId) ? this.getNeighbors(focusId) : null;
      const thick = this.settings.linkThickness;

      // Draw edges
      for (const l of this.links) {
        if (!this.isLinkActive(l)) continue;
        if (!visible.has(l.a.id) || !visible.has(l.b.id)) continue;
        const isHighlighted = focusId && (l.a.id === focusId || l.b.id === focusId);
        const active = !neighbors || isHighlighted;

        ctx.beginPath();
        ctx.moveTo(l.a.x, l.a.y);
        ctx.lineTo(l.b.x, l.b.y);

        if (isHighlighted) {
          ctx.strokeStyle = '#10B981';
          ctx.globalAlpha = 0.85;
          ctx.lineWidth = (1.5 * thick) / this.cam.zoom;
        } else {
          ctx.strokeStyle = l.strength === 'strong' ? '#3F3F46' : '#27272A';
          ctx.globalAlpha = active ? (l.strength === 'strong' ? 0.55 : 0.22) : 0.05;
          ctx.lineWidth = ((l.strength === 'strong' ? 1.05 : 0.6) * thick) / this.cam.zoom;
        }
        ctx.stroke();

        // Optional directional arrowhead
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

      // Draw nodes first
      for (const n of this.nodes) {
        if (!visible.has(n.id)) continue;
        const active = !neighbors || neighbors.has(n.id);
        const isFocused = n.id === this.selectedId || n.id === this.hoveredId || n.id === this.localNodeId;
        const color = FOLDER_COLORS[n.folder] || '#E4E4E7';
        const r = this.getNodeRadius(n);

        if (isFocused) {
          ctx.globalAlpha = 0.22;
          ctx.beginPath();
          ctx.arc(n.x, n.y, r + 5 / this.cam.zoom, 0, Math.PI * 2);
          ctx.fillStyle = '#10B981';
          ctx.fill();
        }

        ctx.globalAlpha = active ? 1 : 0.12;
        ctx.beginPath();
        ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();

        if (isFocused) {
          ctx.strokeStyle = '#10B981';
          ctx.lineWidth = 2 / this.cam.zoom;
          ctx.stroke();
        }
      }

      // Draw labels with zoom-fade + screen-space collision culling (no overlapping text!)
      const fadeThreshold = this.settings.textFadeThreshold;
      const baseLabelAlpha = clamp((this.cam.zoom - (fadeThreshold - 0.35)) / 0.45, 0, 1);
      const fontSize = 11 / clamp(this.cam.zoom, 0.75, 1.35);
      ctx.font = `${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      // Prioritize focused node, its neighbors, then higher-degree hubs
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
        const isHub = (n.degree || 0) >= 6;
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

      // Touch support (1-finger pan/drag, 2-finger pinch-to-zoom, tap-to-select)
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
