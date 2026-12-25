(function (global) {
  'use strict';

  function esc(s) {
    return window.BrepoParser ? window.BrepoParser.escapeHtml(s) : String(s == null ? '' : s);
  }

  function shellQuote(val) {
    return `"${String(val == null ? '' : val).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }

  function formatMoney(amount, currency) {
    if (amount === null || amount === undefined) return 'n/a';
    try {
      return `${currency || 'IDR'} ${Number(amount).toLocaleString('en-US')}`;
    } catch (_) {
      return `${currency || 'IDR'} ${amount}`;
    }
  }

  function createProjectsController(deps) {
    const data = deps.data || {};
    const projects = data.projects || [];
    const schedule = data.schedule || [];
    const stakeholders = data.stakeholders || [];
    const health = data.health || {};
    const currentDevice = data.currentDevice || { id: 'local' };

    let subTab = 'list';
    let filters = { category: '', ownership: '', priority: '', status: '', stakeholder: '' };
    const revealedPricing = new Set();

    const kpiEl = document.getElementById('projects-kpis');
    const bodyEl = document.getElementById('projects-body');
    const tabBtns = document.querySelectorAll('.projects-subtab');

    function renderKpis() {
      if (!kpiEl) return;
      kpiEl.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label mono">Active</div>
          <div class="kpi-val">${health.activeProjects || 0}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label mono">Urgent P0/P1</div>
          <div class="kpi-val">${health.urgentProjects || 0}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label mono">Open Todos</div>
          <div class="kpi-val">${health.openTodos || 0}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label mono">Schedule</div>
          <div class="kpi-val">${health.upcomingSchedule || 0}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label mono">Dirty Repos</div>
          <div class="kpi-val">${health.dirtyProjects || 0}</div>
        </div>
      `;
    }

    function bindActions(container) {
      container.querySelectorAll('[data-copy-cmd]').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          deps.copyText(btn.getAttribute('data-copy-cmd'), 'CLI command copied');
        });
      });
      container.querySelectorAll('[data-open-path]').forEach(function (el) {
        el.addEventListener('click', function () {
          deps.openByPath(el.getAttribute('data-open-path'));
        });
      });
      container.querySelectorAll('[data-reveal-price]').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
          e.stopPropagation();
          const slug = btn.getAttribute('data-reveal-price');
          if (revealedPricing.has(slug)) revealedPricing.delete(slug);
          else revealedPricing.add(slug);
          renderList();
        });
      });
    }

    function renderActivityLine(p) {
      const a = p.activity;
      const devicesStr = (p.held_on || []).length ? `devices: ${esc(p.held_on.join(', '))}` : `not synced on ${esc(currentDevice.id)}`;
      if (!a || !a.exists) {
        return `<div class="proj-activity mono muted">Workspace: ${devicesStr}</div>`;
      }
      if (a.is_git) {
        return `<div class="proj-activity mono">Git <code>${esc(a.branch || '?')}</code> · ${a.total_commits || 0} commits · ${a.dirty_files || 0} dirty · last ${esc(a.last_activity || '-')} · <span class="muted">${devicesStr}</span></div>`;
      }
      return `<div class="proj-activity mono">Files: ${a.file_count || 0} · ${(a.detected_formats || []).join('/') || 'mixed'} · last ${esc(a.last_activity || '-')} · <span class="muted">${devicesStr}</span></div>`;
    }

    function renderList() {
      const categories = ['', 'software', 'business', 'team-lead', 'content', 'video', 'design', 'academic', 'archive', 'scratch', 'other'];
      const ownerships = ['', 'personal', 'office', 'client', 'team', 'academic'];
      const priorities = ['', 'P0', 'P1', 'P2', 'P3'];

      const filtered = projects.filter(function (p) {
        if (filters.category && p.category !== filters.category) return false;
        if (filters.ownership && p.ownership !== filters.ownership) return false;
        if (filters.priority && p.priority !== filters.priority) return false;
        if (filters.status && p.status !== filters.status) return false;
        if (filters.stakeholder) {
          const q = filters.stakeholder.toLowerCase();
          if (!(p.stakeholder_names || []).some(function (n) { return n.toLowerCase().includes(q); })) return false;
        }
        return true;
      });

      const cards = filtered.length
        ? filtered.map(function (p) {
            const ts = p.todo_stats || { total: 0, done: 0, open: 0 };
            const pct = ts.total ? Math.round((ts.done / ts.total) * 100) : 0;
            const briefCmd = `node tools/brepo.js project brief ${p.slug}`;
            const syncCmd = `node tools/brepo.js project sync ${p.slug}`;
            const priCls = p.priority === 'P0' ? 'tag-private' : (p.priority === 'P1' ? 'badge-warn' : '');

            let priceHtml = '';
            if (p.commercial && p.commercial.pricing !== null && p.commercial.pricing !== undefined) {
              const shown = revealedPricing.has(p.slug);
              priceHtml = `<button class="tag-badge tag-private price-btn" type="button" data-reveal-price="${esc(p.slug)}" title="Toggle private pricing">${shown ? esc(formatMoney(p.commercial.pricing, p.commercial.currency)) : '•••• (private)'}</button>`;
            }

            const nextDue = p.schedule && p.schedule.target_date ? `<span class="mono muted" style="font-size:10px;">due ${esc(p.schedule.target_date)}</span>` : '';

            return `<div class="factory-card proj-card" data-open-path="${esc(p.relPath)}">
              <div class="factory-card-head">
                <span class="tag-badge ${priCls}">${esc(p.priority)}</span>
                <span class="tag-badge badge-plane">${esc(p.category)}</span>
                <span class="tag-badge">${esc(p.ownership)}</span>
                <span class="tag-badge badge-ok">${esc(p.status)}</span>
                ${priceHtml}
                <span style="margin-left:auto;">${nextDue}</span>
              </div>
              <div class="factory-card-title" style="font-weight:600;">${esc(p.title)}</div>
              <div class="muted" style="font-size:12px;margin:3px 0 6px;">${esc(p.summary || '')}</div>
              ${renderActivityLine(p)}
              ${ts.total ? `<div class="conf-row" style="margin-top:6px;"><span class="mono muted">todos ${ts.done}/${ts.total}</span><div class="conf-track"><div class="conf-fill" style="width:${pct}%"></div></div></div>` : ''}
              <div class="factory-card-actions">
                <button class="btn-ghost mono" type="button" data-copy-cmd="${esc(briefCmd)}">Copy brief</button>
                <button class="btn-ghost mono" type="button" data-copy-cmd="${esc(syncCmd)}">Copy sync</button>
              </div>
            </div>`;
          }).join('')
        : '<div class="muted" style="font-size:12px;padding:12px 0;">No projects match filters.</div>';

      bodyEl.innerHTML = `
        <div class="search-filters-row" style="margin-bottom:10px;">
          <select id="pf-cat" class="filter-select">${categories.map(function (c) { return `<option value="${c}" ${filters.category === c ? 'selected' : ''}>${c || 'All categories'}</option>`; }).join('')}</select>
          <select id="pf-own" class="filter-select">${ownerships.map(function (o) { return `<option value="${o}" ${filters.ownership === o ? 'selected' : ''}>${o || 'All ownership'}</option>`; }).join('')}</select>
          <select id="pf-pri" class="filter-select">${priorities.map(function (pr) { return `<option value="${pr}" ${filters.priority === pr ? 'selected' : ''}>${pr || 'All priority'}</option>`; }).join('')}</select>
          <input id="pf-stk" class="filter-select" type="search" placeholder="Filter person..." value="${esc(filters.stakeholder)}" style="min-width:120px;" />
        </div>
        ${cards}
        <div class="factory-section-title mono" style="margin-top:18px;">New Project Composer (Zero-Intrusion)</div>
        ${renderNewProjectComposer()}
      `;

      document.getElementById('pf-cat').addEventListener('change', function (e) { filters.category = e.target.value; renderList(); });
      document.getElementById('pf-own').addEventListener('change', function (e) { filters.ownership = e.target.value; renderList(); });
      document.getElementById('pf-pri').addEventListener('change', function (e) { filters.priority = e.target.value; renderList(); });
      document.getElementById('pf-stk').addEventListener('change', function (e) { filters.stakeholder = e.target.value; renderList(); });
      bindActions(bodyEl);
      bindComposer();
    }

    function renderNewProjectComposer() {
      return `<div class="composer-card">
        <div class="muted" style="font-size:11px;">Creates dossier under <code>knowledge/projects/&lt;slug&gt;/</code> with zero Brepo files inside <code>projects/&lt;slug&gt;/</code>.</div>
        <div class="composer-row">
          <input id="np-slug" class="search-input" type="text" placeholder="slug (e.g. youtube-ai)" style="max-width:170px;" />
          <select id="np-cat" class="search-input" style="max-width:140px;">
            <option value="software">software</option>
            <option value="business">business</option>
            <option value="team-lead">team-lead</option>
            <option value="content">content</option>
            <option value="video">video</option>
            <option value="design">design</option>
            <option value="academic">academic</option>
            <option value="other">other</option>
          </select>
          <select id="np-own" class="search-input" style="max-width:130px;">
            <option value="personal">personal</option>
            <option value="office">office</option>
            <option value="client">client</option>
            <option value="team">team</option>
            <option value="academic">academic</option>
          </select>
          <select id="np-pri" class="search-input" style="max-width:85px;">
            <option value="P0">P0</option>
            <option value="P1">P1</option>
            <option value="P2" selected>P2</option>
            <option value="P3">P3</option>
          </select>
        </div>
        <input id="np-title" class="search-input" type="text" placeholder="Project title" />
        <input id="np-summary" class="search-input" type="text" placeholder="One-sentence summary (required)" />
        <label class="inline-check"><input id="np-mini" type="checkbox" /><span>Mini / experiment (project.md only, no extra docs)</span></label>
        <pre class="cmd-preview"><code id="np-cmd"></code></pre>
        <button id="np-copy" class="btn-primary" type="button">Copy project new CLI</button>
      </div>`;
    }

    function bindComposer() {
      const ids = ['np-slug', 'np-cat', 'np-own', 'np-pri', 'np-title', 'np-summary', 'np-mini'];
      const els = ids.map(function (id) { return document.getElementById(id); });
      const out = document.getElementById('np-cmd');
      const copy = document.getElementById('np-copy');
      if (!out || !copy) return;

      function update() {
        const slug = (els[0].value || 'my-project').trim();
        const cat = els[1].value;
        const own = els[2].value;
        const pri = els[3].value;
        const title = (els[4].value || slug).trim();
        const summary = (els[5].value || 'Short project summary.').trim();
        const mini = els[6].checked ? ' --mini' : '';
        out.textContent = `node tools/brepo.js project new ${slug} --category ${cat} --ownership ${own} --priority ${pri} --title ${shellQuote(title)} --summary ${shellQuote(summary)}${mini}`;
      }
      els.forEach(function (el) { el.addEventListener('input', update); el.addEventListener('change', update); });
      copy.addEventListener('click', function () { deps.copyText(out.textContent, 'project new command copied'); });
      update();
    }

    function renderSchedule() {
      bodyEl.innerHTML = schedule.length
        ? schedule.map(function (ev) {
            const cls = ev.kind === 'deadline' ? 'tag-private' : (ev.kind === 'appointment' ? 'badge-ok' : 'badge-warn');
            return `<div class="factory-card" data-open-path="knowledge/projects/${esc(ev.project)}/project.md">
              <div class="factory-card-head">
                <span class="tag-badge ${cls}">${esc(ev.kind)}</span>
                <span class="tag-badge">${esc(ev.priority)}</span>
                <span class="mono" style="font-size:11px;">${esc(ev.date)}</span>
                <span class="mono muted" style="font-size:10px;margin-left:auto;">${esc(ev.project)}</span>
              </div>
              <div class="factory-card-title">${esc(ev.title)}</div>
              ${ev.with || ev.location ? `<div class="mono muted" style="font-size:11px;">${esc([ev.with, ev.location].filter(Boolean).join(' · '))}</div>` : ''}
            </div>`;
          }).join('')
        : '<div class="muted" style="font-size:12px;">No upcoming appointments, deadlines, or due todos.</div>';
      bindActions(bodyEl);
    }

    function renderPeople() {
      bodyEl.innerHTML = stakeholders.length
        ? stakeholders.map(function (st) {
            const projs = (st.projects || []).map(function (pr) {
              return `<div class="entity-fact" data-open-path="knowledge/projects/${esc(pr.slug)}/project.md">
                <div><span class="mono" style="color:var(--accent);">${esc(pr.slug)}</span> — ${esc(pr.title)}</div>
                <span class="tag-badge">${esc(pr.role || pr.status)}</span>
              </div>`;
            }).join('');
            return `<div class="factory-card">
              <div class="factory-card-head">
                <strong>${esc(st.name)}</strong>
                ${(st.roles || []).map(function (r) { return `<span class="tag-badge">${esc(r)}</span>`; }).join('')}
              </div>
              ${projs}
            </div>`;
          }).join('')
        : '<div class="muted" style="font-size:12px;">No stakeholders registered yet.</div>';
      bindActions(bodyEl);
    }

    function render() {
      renderKpis();
      tabBtns.forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-projects-tab') === subTab);
      });
      if (subTab === 'list') renderList();
      else if (subTab === 'schedule') renderSchedule();
      else if (subTab === 'people') renderPeople();
    }

    tabBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        subTab = btn.getAttribute('data-projects-tab');
        render();
      });
    });

    return { render };
  }

  global.BrepoProjects = {
    createProjectsController
  };
})(window);
