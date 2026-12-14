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

  class BrainGraph {
    constructor(canvas, data, callbacks) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.callbacks = callbacks || {};
      this.filterFolder = 'all';
      this.hoveredId = null;
      this.selectedId = null;
      this.dragNode = null;
      this.isPanning = false;
      this.panStart = { x: 0, y: 0 };
      this.cam = { x: 0, y: 0, zoom: 1 };
      this.pinchDist = null;
      this.pointerMoved = false;

      this.setData(data);
      this.resize();
      this.bindEvents();
      this.loop();
    }

    setData(data) {
      const rawNodes = (data && data.nodes) || [];
      const rawLinks = (data && data.links) || [];
      this.nodes = rawNodes.map((n, i) => {
        const angle = (i / Math.max(1, rawNodes.length)) * Math.PI * 2;
        const radius = 80 + (i % 3) * 45;
        return {
          ...n,
          x: Math.cos(angle) * radius,
          y: Math.sin(angle) * radius,
          vx: 0,
          vy: 0,
          r: n.folder === 'profile' ? 7 : 5.5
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
    }

    setFilter(folder) {
      this.filterFolder = folder;
    }

    resetView() {
      this.cam = { x: 0, y: 0, zoom: 1 };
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

    findNodeAt(sx, sy, hitRadius) {
      const w = this.screenToWorld(sx, sy);
      const rLimit = (hitRadius || 16) / this.cam.zoom;
      for (let i = this.nodes.length - 1; i >= 0; i--) {
        const n = this.nodes[i];
        if (this.filterFolder !== 'all' && n.folder !== this.filterFolder) continue;
        const dx = n.x - w.x;
        const dy = n.y - w.y;
        if (dx * dx + dy * dy <= (n.r + rLimit) * (n.r + rLimit)) return n;
      }
      return null;
    }

    getNeighbors(nodeId) {
      const set = new Set([nodeId]);
      for (const l of this.links) {
        if (l.a.id === nodeId) set.add(l.b.id);
        if (l.b.id === nodeId) set.add(l.a.id);
      }
      return set;
    }

    stepPhysics() {
      const nodes = this.nodes;
      const len = nodes.length;

      for (let i = 0; i < len; i++) {
        const a = nodes[i];
        // Center gravity
        a.vx -= a.x * 0.0025;
        a.vy -= a.y * 0.0025;

        for (let j = i + 1; j < len; j++) {
          const b = nodes[j];
          const dx = b.x - a.x || 0.1;
          const dy = b.y - a.y || 0.1;
          const distSq = dx * dx + dy * dy + 25;
          const force = 650 / distSq;
          const dist = Math.sqrt(distSq);
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
      }

      for (const l of this.links) {
        const dx = l.b.x - l.a.x;
        const dy = l.b.y - l.a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const target = l.strength === 'strong' ? 90 : 145;
        const k = l.strength === 'strong' ? 0.025 : 0.008;
        const f = (dist - target) * k;
        const fx = (dx / dist) * f;
        const fy = (dy / dist) * f;
        l.a.vx += fx;
        l.a.vy += fy;
        l.b.vx -= fx;
        l.b.vy -= fy;
      }

      for (const n of nodes) {
        if (this.dragNode === n) continue;
        n.vx *= 0.85;
        n.vy *= 0.85;
        n.x += n.vx;
        n.y += n.vy;
      }
    }

    draw() {
      const ctx = this.ctx;
      ctx.clearRect(0, 0, this.width, this.height);
      ctx.save();
      ctx.translate(this.width / 2, this.height / 2);
      ctx.scale(this.cam.zoom, this.cam.zoom);
      ctx.translate(this.cam.x, this.cam.y);

      const focusId = this.hoveredId || this.selectedId;
      const neighbors = focusId ? this.getNeighbors(focusId) : null;

      // Draw edges
      for (const l of this.links) {
        if (
          this.filterFolder !== 'all' &&
          l.a.folder !== this.filterFolder &&
          l.b.folder !== this.filterFolder
        ) {
          continue;
        }
        const active = !neighbors || (neighbors.has(l.a.id) && neighbors.has(l.b.id));
        ctx.beginPath();
        ctx.moveTo(l.a.x, l.a.y);
        ctx.lineTo(l.b.x, l.b.y);
        ctx.strokeStyle = l.strength === 'strong' ? '#3F3F46' : '#27272A';
        ctx.globalAlpha = active ? (l.strength === 'strong' ? 0.9 : 0.45) : 0.08;
        ctx.lineWidth = l.strength === 'strong' ? 1.4 / this.cam.zoom : 0.8 / this.cam.zoom;
        ctx.stroke();
      }

      // Draw nodes
      ctx.font = `${11 / Math.max(0.7, Math.min(1.3, this.cam.zoom))}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      for (const n of this.nodes) {
        if (this.filterFolder !== 'all' && n.folder !== this.filterFolder) continue;
        const active = !neighbors || neighbors.has(n.id);
        const color = FOLDER_COLORS[n.folder] || '#E4E4E7';

        ctx.globalAlpha = active ? 1 : 0.16;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();

        if (n.id === this.selectedId || n.id === this.hoveredId) {
          ctx.strokeStyle = '#10B981';
          ctx.lineWidth = 2 / this.cam.zoom;
          ctx.stroke();
        }

        ctx.fillStyle = active ? '#F4F4F5' : '#71717A';
        ctx.fillText(n.title, n.x, n.y + n.r + 4);
      }

      ctx.restore();
    }

    loop() {
      this.stepPhysics();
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

      window.addEventListener('mouseup', (e) => {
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
        const factor = e.deltaY < 0 ? 1.1 : 0.9;
        this.cam.zoom = Math.max(0.3, Math.min(3, this.cam.zoom * factor));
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
          } else if (this.isPanning) {
            this.cam.x += (p.x - this.panStart.x) / this.cam.zoom;
            this.cam.y += (p.y - this.panStart.y) / this.cam.zoom;
            this.panStart = p;
          }
        } else if (e.touches.length === 2 && this.pinchDist) {
          e.preventDefault();
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          const dist = Math.hypot(dx, dy);
          this.cam.zoom = Math.max(0.3, Math.min(3, this.cam.zoom * (dist / this.pinchDist)));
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
})(window);
