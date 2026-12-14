(function (global) {
  'use strict';

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function setupCanvas(canvas, heightPx) {
    const parent = canvas.parentElement;
    const width = Math.max(240, (parent ? parent.clientWidth : 360) - 2);
    const height = heightPx || 240;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.style.width = width + 'px';
    canvas.style.height = height + 'px';
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    return { ctx, width, height };
  }

  // 1. Spider / Radar Chart (Canvas 2D)
  function drawSpiderChart(canvas, items, accentColor) {
    const { ctx, width, height } = setupCanvas(canvas, 280);
    if (!items || items.length < 3) return;

    const cx = width / 2;
    const cy = height / 2 + 4;
    const radius = Math.min(width, height) * 0.34;
    const count = items.length;
    const rings = 5;
    const color = accentColor || '#10B981';

    // Concentric polygon grid
    for (let r = 1; r <= rings; r++) {
      const rr = (radius * r) / rings;
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count - Math.PI / 2;
        const x = cx + Math.cos(ang) * rr;
        const y = cy + Math.sin(ang) * rr;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = r === rings ? '#3F3F46' : '#27272A';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Spokes & labels
    ctx.font = '11px -apple-system, BlinkMacSystemFont, sans-serif';
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count - Math.PI / 2;
      const x = cx + Math.cos(ang) * radius;
      const y = cy + Math.sin(ang) * radius;

      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(x, y);
      ctx.strokeStyle = '#27272A';
      ctx.lineWidth = 1;
      ctx.stroke();

      const lx = cx + Math.cos(ang) * (radius + 20);
      const ly = cy + Math.sin(ang) * (radius + 16);
      ctx.textAlign = Math.cos(ang) > 0.2 ? 'left' : Math.cos(ang) < -0.2 ? 'right' : 'center';
      ctx.textBaseline = Math.sin(ang) > 0.3 ? 'top' : Math.sin(ang) < -0.3 ? 'bottom' : 'middle';
      ctx.fillStyle = '#E4E4E7';
      ctx.fillText(items[i].label, lx, ly);
    }

    // Data polygon
    ctx.beginPath();
    const pts = [];
    for (let i = 0; i < count; i++) {
      const val = Math.max(0, Math.min(100, Number(items[i].value) || 0)) / 100;
      const ang = (Math.PI * 2 * i) / count - Math.PI / 2;
      const x = cx + Math.cos(ang) * radius * val;
      const y = cy + Math.sin(ang) * radius * val;
      pts.push({ x, y, val: items[i].value });
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Vertex dots
    pts.forEach((p) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = '#09090B';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });
  }

  // 2. Bar Chart (Vertical — Timeline / Yearly Projects)
  function drawBarChart(canvas, items, barColor) {
    const { ctx, width, height } = setupCanvas(canvas, 220);
    if (!items || !items.length) return;

    const pad = { top: 22, right: 14, bottom: 32, left: 32 };
    const chartW = width - pad.left - pad.right;
    const chartH = height - pad.top - pad.bottom;
    const maxVal = Math.max(1, ...items.map((d) => Number(d.value) || 0));

    // Horizontal grid lines
    const steps = 4;
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let s = 0; s <= steps; s++) {
      const y = pad.top + chartH - (chartH * s) / steps;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(width - pad.right, y);
      ctx.strokeStyle = '#1F1F23';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#71717A';
      ctx.fillText(String(Math.round((maxVal * s) / steps)), pad.left - 6, y);
    }

    const slot = chartW / items.length;
    const barW = Math.min(36, Math.max(12, slot * 0.56));
    items.forEach((d, i) => {
      const v = Number(d.value) || 0;
      const h = (v / maxVal) * chartH;
      const x = pad.left + i * slot + (slot - barW) / 2;
      const y = pad.top + chartH - h;

      ctx.fillStyle = d.color || barColor || '#38BDF8';
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(x, y, barW, h, [4, 4, 0, 0]) : ctx.rect(x, y, barW, h);
      ctx.fill();

      ctx.fillStyle = '#E4E4E7';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(String(v), x + barW / 2, y - 4);

      ctx.fillStyle = '#A1A1AA';
      ctx.textBaseline = 'top';
      ctx.fillText(String(d.label), x + barW / 2, pad.top + chartH + 8);
    });
  }

  // 3. Donut Chart (Knowledge Base Distribution)
  function drawDonutChart(canvas, items) {
    const { ctx, width, height } = setupCanvas(canvas, 220);
    if (!items || !items.length) return;

    const total = items.reduce((s, d) => s + (Number(d.value) || 0), 0) || 1;
    const cx = Math.min(width * 0.32, 110);
    const cy = height / 2;
    const outerR = Math.min(cx - 14, height * 0.4);
    const innerR = outerR * 0.6;

    let start = -Math.PI / 2;
    items.forEach((d) => {
      const frac = (Number(d.value) || 0) / total;
      const end = start + frac * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, start, end);
      ctx.arc(cx, cy, innerR, end, start, true);
      ctx.closePath();
      ctx.fillStyle = d.color || '#10B981';
      ctx.fill();
      start = end;
    });

    // Center total
    ctx.fillStyle = '#F4F4F5';
    ctx.font = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(total), cx, cy - 6);
    ctx.fillStyle = '#A1A1AA';
    ctx.font = '10px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText('nodes', cx, cy + 12);

    // Legend on right
    const lx = cx + outerR + 24;
    const lineH = 20;
    const startY = Math.max(16, cy - (items.length * lineH) / 2);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    items.slice(0, 9).forEach((d, i) => {
      const y = startY + i * lineH + 6;
      ctx.beginPath();
      ctx.arc(lx, y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = d.color || '#10B981';
      ctx.fill();

      ctx.fillStyle = '#E4E4E7';
      ctx.font = '11px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(d.label, lx + 12, y);

      ctx.fillStyle = '#71717A';
      ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(String(d.value), width - 10, y);
      ctx.textAlign = 'left';
    });
  }

  function parseMetrics(nodes) {
    const mNode = nodes.find((n) => n.path === 'profile/metrics.json');
    if (!mNode || !mNode.content) return null;
    try {
      return JSON.parse(mNode.content);
    } catch (_) {
      return null;
    }
  }

  function buildAutoRadar(nodes, links) {
    const folders = ['profile', 'memories', 'agents', 'skills', 'rules', 'inbox'];
    const maxCount = Math.max(1, ...folders.map((f) => nodes.filter((n) => n.folder === f).length));
    return folders.map((f) => {
      const count = nodes.filter((n) => n.folder === f).length;
      return { label: f, value: Math.round(Math.min(100, (Math.sqrt(count) / Math.sqrt(maxCount)) * 100)) };
    });
  }

  function buildGroupDistribution(nodes, colors) {
    const map = new Map();
    const fallback = ['#2DD4BF', '#FB923C', '#C084FC', '#4ADE80', '#F43F5E', '#818CF8'];
    nodes.forEach((n) => {
      const parts = String(n.path || '').split('/').filter(Boolean);
      const grp = parts.length >= 3
        ? (parts[0] === 'skills' && parts[1] === 'builtin' && parts.length === 3 ? 'skills' : parts.slice(0, -1).join('/'))
        : (n.folder || 'other');
      map.set(grp, (map.get(grp) || 0) + 1);
    });
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([label, value], i) => ({
        label,
        value,
        color: (colors && colors[label]) || fallback[i % fallback.length]
      }));
  }

  function buildTopHubs(nodes, links) {
    const deg = new Map();
    links.forEach((l) => {
      if (l.strength === 'strong') {
        deg.set(l.source, (deg.get(l.source) || 0) + 1);
        deg.set(l.target, (deg.get(l.target) || 0) + 1);
      }
    });
    return nodes
      .map((n) => ({ node: n, degree: deg.get(n.id) || 0 }))
      .sort((a, b) => b.degree - a.degree)
      .slice(0, 7);
  }

  class BrepoInsights {
    constructor(container, data, callbacks) {
      this.container = container;
      this.data = data || { nodes: [], links: [] };
      this.callbacks = callbacks || {};
      this.revealPrivate = false;
      this.activeFilter = 'all';
    }

    render() {
      const nodes = this.data.nodes || [];
      const links = this.data.links || [];
      const colors = global.BREPO_FOLDER_COLORS || {};
      const metrics = parseMetrics(nodes);

      const radarItems = (metrics && metrics.skill_radar && metrics.skill_radar.length >= 3)
        ? metrics.skill_radar
        : buildAutoRadar(nodes, links);
      const radarTitle = (metrics && metrics.skill_radar) ? 'Skill Spider (Radar)' : 'Knowledge Coverage Spider';

      const languages = (metrics && metrics.languages) || [];
      const timeline = (metrics && metrics.project_timeline) || [];
      const achievements = (metrics && metrics.achievements) || [];
      const finance = (metrics && metrics.finance) || null;
      const distItems = buildGroupDistribution(nodes, colors);
      const topHubs = buildTopHubs(nodes, links);

      const strongLinks = links.filter((l) => l.strength === 'strong').length;

      this.container.innerHTML = `
        <div class="insights-kpi-row">
          <div class="kpi-card"><div class="kpi-val mono">${nodes.length}</div><div class="kpi-label">Total Nodes</div></div>
          <div class="kpi-card"><div class="kpi-val mono">${strongLinks}</div><div class="kpi-label">Strong Links</div></div>
          <div class="kpi-card"><div class="kpi-val mono">${distItems.length}</div><div class="kpi-label">Knowledge Groups</div></div>
          <div class="kpi-card"><div class="kpi-val mono">${achievements.length || nodes.filter((n) => n.folder === 'memories').length}</div><div class="kpi-label">${achievements.length ? 'Achievements' : 'Memories'}</div></div>
        </div>

        <div class="insights-grid">
          <section class="insight-card" data-cat="skills">
            <div class="insight-card-head">
              <h2>${escapeHtml(radarTitle)}</h2>
              <span class="mono muted">RADAR</span>
            </div>
            <div class="chart-box"><canvas id="chart-spider"></canvas></div>
          </section>

          <section class="insight-card" data-cat="overview">
            <div class="insight-card-head">
              <h2>Knowledge Distribution</h2>
              <span class="mono muted">DONUT</span>
            </div>
            <div class="chart-box"><canvas id="chart-donut"></canvas></div>
          </section>

          ${timeline.length ? `
          <section class="insight-card" data-cat="projects">
            <div class="insight-card-head">
              <h2>Projects & Activity Timeline</h2>
              <span class="mono muted">BAR</span>
            </div>
            <div class="chart-box"><canvas id="chart-timeline"></canvas></div>
          </section>
          ` : ''}

          ${languages.length ? `
          <section class="insight-card" data-cat="skills">
            <div class="insight-card-head">
              <h2>Languages & Core Stack</h2>
              <span class="mono muted">${languages.length} TRACKED</span>
            </div>
            <div class="skill-bars">
              ${languages.map((l) => `
                <div class="skill-bar-item ${l.link ? 'clickable' : ''}" ${l.link ? `data-link="${escapeHtml(l.link)}"` : ''}>
                  <div class="skill-bar-meta">
                    <span class="skill-bar-name">${escapeHtml(l.name)}</span>
                    <span class="mono muted">${escapeHtml(l.experience || `${l.level}%`)}</span>
                  </div>
                  <div class="skill-bar-track">
                    <div class="skill-bar-fill" style="width:${Math.max(5, Math.min(100, Number(l.level) || 0))}%; background:${escapeHtml(l.color || '#10B981')}"></div>
                  </div>
                </div>
              `).join('')}
            </div>
          </section>
          ` : ''}

          ${achievements.length ? `
          <section class="insight-card insight-wide" data-cat="achievements">
            <div class="insight-card-head">
              <h2>Achievements & Key Milestones</h2>
              <span class="mono muted">${achievements.length} ITEMS</span>
            </div>
            <div class="achievements-grid">
              ${achievements.map((a) => `
                <div class="achievement-item ${a.link ? 'clickable' : ''}" ${a.link ? `data-link="${escapeHtml(a.link)}"` : ''}>
                  <div class="achievement-top">
                    <span class="achievement-badge mono">${escapeHtml(a.badge || 'MILESTONE')}</span>
                    <span class="mono muted">${escapeHtml(a.year || '')}</span>
                  </div>
                  <div class="achievement-title">${escapeHtml(a.title)}</div>
                  <div class="achievement-desc">${escapeHtml(a.detail || '')}</div>
                </div>
              `).join('')}
            </div>
          </section>
          ` : ''}

          ${finance ? `
          <section class="insight-card insight-wide" data-cat="finance">
            <div class="insight-card-head">
              <h2>Finance & Life Targets <span class="tag-badge tag-private">private</span></h2>
              <button id="toggle-private-finance" class="btn-ghost mono" type="button">${this.revealPrivate ? 'Hide Private' : 'Reveal Private'}</button>
            </div>
            <div class="finance-body ${this.revealPrivate ? '' : 'is-masked'}">
              <div class="finance-kpis">
                ${(finance.targets || []).map((t) => `
                  <div class="finance-kpi">
                    <div class="finance-kpi-label">${escapeHtml(t.label)}</div>
                    <div class="finance-kpi-val mono">${escapeHtml(t.value)}</div>
                    ${t.note ? `<div class="finance-kpi-note">${escapeHtml(t.note)}</div>` : ''}
                  </div>
                `).join('')}
              </div>
              ${(finance.goals || []).length ? `
              <div class="finance-goals">
                ${finance.goals.map((g) => `
                  <div class="skill-bar-item">
                    <div class="skill-bar-meta">
                      <span class="skill-bar-name">${escapeHtml(g.label)}</span>
                      <span class="mono muted">${escapeHtml(g.status || `${g.progress || 0}%`)}</span>
                    </div>
                    <div class="skill-bar-track">
                      <div class="skill-bar-fill" style="width:${Math.max(2, Math.min(100, Number(g.progress) || 0))}%; background:#FBBF24"></div>
                    </div>
                  </div>
                `).join('')}
              </div>
              ` : ''}
            </div>
          </section>
          ` : ''}

          <section class="insight-card insight-wide" data-cat="overview">
            <div class="insight-card-head">
              <h2>Top Connected Knowledge Hubs</h2>
              <span class="mono muted">STRONG LINKS</span>
            </div>
            <div class="skill-bars">
              ${topHubs.map((h) => {
                const pct = Math.round((h.degree / Math.max(1, topHubs[0].degree)) * 100);
                return `
                  <div class="skill-bar-item clickable" data-node-id="${escapeHtml(h.node.id)}">
                    <div class="skill-bar-meta">
                      <span class="skill-bar-name">${escapeHtml(h.node.title)}</span>
                      <span class="mono muted">${h.degree} links</span>
                    </div>
                    <div class="skill-bar-track">
                      <div class="skill-bar-fill" style="width:${pct}%; background:#A78BFA"></div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </section>
        </div>
      `;

      // Draw canvases
      const spiderEl = document.getElementById('chart-spider');
      if (spiderEl) drawSpiderChart(spiderEl, radarItems, '#10B981');

      const donutEl = document.getElementById('chart-donut');
      if (donutEl) drawDonutChart(donutEl, distItems);

      const timelineEl = document.getElementById('chart-timeline');
      if (timelineEl && timeline.length) drawBarChart(timelineEl, timeline, '#38BDF8');

      // Bind finance privacy reveal toggle
      const privBtn = document.getElementById('toggle-private-finance');
      if (privBtn) {
        privBtn.addEventListener('click', () => {
          this.revealPrivate = !this.revealPrivate;
          this.render();
        });
      }

      // Bind clickable links to open notes directly
      this.container.querySelectorAll('[data-link]').forEach((el) => {
        el.addEventListener('click', () => {
          if (this.callbacks.onOpenRef) this.callbacks.onOpenRef(el.dataset.link);
        });
      });
      this.container.querySelectorAll('[data-node-id]').forEach((el) => {
        el.addEventListener('click', () => {
          if (this.callbacks.onOpenId) this.callbacks.onOpenId(el.dataset.nodeId);
        });
      });
    }
  }

  global.BrepoInsights = BrepoInsights;
})(window);
