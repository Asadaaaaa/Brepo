(function (global) {
  'use strict';

  function esc(s) {
    return window.BrepoParser ? window.BrepoParser.escapeHtml(s) : String(s || '');
  }

  function shellQuote(val) {
    const s = String(val == null ? '' : val);
    return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }

  function renderLineageHtml(chain) {
    if (!Array.isArray(chain) || !chain.length) {
      return '<div class="muted" style="font-size:12px;">No provenance chain recorded.</div>';
    }
    return '<div class="lineage-list">' + chain.map(function (step) {
      return `<div class="lineage-step" data-open-path="${esc(step.path)}" style="margin-left:${Math.min(step.depth * 10, 30)}px;">
        <div class="lineage-rel mono">${esc(step.relation)} · ${esc(step.type)}</div>
        <div class="lineage-title truncate">${esc(step.title || step.id)}</div>
        <div class="mono muted lineage-path truncate">${esc(step.path)}</div>
      </div>`;
    }).join('') + '</div>';
  }

  function createFactoryController(deps) {
    const data = deps.data || {};
    const factory = data.factory || { signals: [], proposals: [], reviews: [], receipts: [], timeline: [], conflicts: [], stale: [], findings: [] };
    const health = data.health || {};
    const entities = data.entities || [];
    const lintReport = data.lintReport || { ok: true, errors: [], warnings: [], generated_status: 'clean' };

    let subTab = 'queue';
    let entityAsOf = '';

    const kpiEl = document.getElementById('factory-kpis');
    const bodyEl = document.getElementById('factory-body');
    const tabBtns = document.querySelectorAll('.factory-subtab');

    function renderKpis() {
      if (!kpiEl) return;
      const lintCls = lintReport.ok ? 'kpi-ok' : 'kpi-danger';
      kpiEl.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label mono">Open Signals</div>
          <div class="kpi-val">${health.openSignals || 0}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label mono">Pending Proposals</div>
          <div class="kpi-val">${health.pendingProposals || 0}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label mono">Conflicts</div>
          <div class="kpi-val">${health.conflicts || 0}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label mono">Stale</div>
          <div class="kpi-val">${health.stale || 0}</div>
        </div>
        <div class="kpi-card ${lintCls}">
          <div class="kpi-label mono">Digest / Lint</div>
          <div class="kpi-val mono">${lintReport.ok ? 'CLEAN' : `${lintReport.error_count} ERR`}</div>
        </div>
      `;
    }

    function bindCopyButtons(container) {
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
    }

    function renderQueue() {
      const openSigs = (factory.signals || []).filter(function (s) {
        return s.status === 'open' || s.status === 'proposed';
      });
      const pendingProps = (factory.proposals || []).filter(function (p) {
        return p.status !== 'published' && p.status !== 'rejected';
      });

      const sigHtml = openSigs.length
        ? openSigs.map(function (s) {
            const dismissCmd = `node tools/brepo.js dismiss signal ${s.id} --reason "Triaged"`;
            const sevCls = s.severity === 'high' ? 'tag-private' : (s.severity === 'medium' ? 'badge-warn' : '');
            return `<div class="factory-card" data-open-path="${esc(s.path)}">
              <div class="factory-card-head">
                <span class="tag-badge ${sevCls}">${esc(s.severity)}</span>
                <span class="tag-badge">${esc(s.kind)}</span>
                <span class="tag-badge">${esc(s.status)}</span>
                <span class="mono muted truncate" style="font-size:10px;margin-left:auto;">${esc(s.id)}</span>
              </div>
              <div class="factory-card-title">${esc(s.summary)}</div>
              <div class="factory-card-actions">
                <button class="btn-ghost mono" type="button" data-copy-cmd="${esc(dismissCmd)}">Copy Dismiss CLI</button>
              </div>
            </div>`;
          }).join('')
        : '<div class="muted" style="font-size:12px;">No open signals.</div>';

      const propHtml = pendingProps.length
        ? pendingProps.map(function (p) {
            const opsCount = Array.isArray(p.ops) ? p.ops.length : 0;
            const approveCmd = `node tools/brepo.js review approve --proposal-id ${p.id} --reviewer agent-reviewer-00000002 --comment "Verified."`;
            const publishCmd = `node tools/brepo.js publish --proposal-id ${p.id} --publisher agent-reviewer-00000002 --yes --rebuild`;
            const rejectCmd = `node tools/brepo.js review reject --proposal-id ${p.id} --reviewer agent-reviewer-00000002 --comment "Needs revision."`;
            return `<div class="factory-card" data-open-path="${esc(p.path)}">
              <div class="factory-card-head">
                <span class="tag-badge badge-warn">${esc(p.status)}</span>
                <span class="tag-badge">${esc(p.namespace)}</span>
                <span class="mono muted" style="font-size:10px;">${opsCount} op(s)</span>
                <span class="mono muted truncate" style="font-size:10px;margin-left:auto;">${esc(String(p.content_hash || '').slice(0, 18))}…</span>
              </div>
              <div class="factory-card-title">${esc(p.title)}</div>
              <div class="factory-card-actions">
                <button class="btn-ghost mono" type="button" data-copy-cmd="${esc(approveCmd)}">Copy Approve</button>
                <button class="btn-ghost mono" type="button" data-copy-cmd="${esc(publishCmd)}">Copy Publish</button>
                <button class="btn-ghost mono" type="button" data-copy-cmd="${esc(rejectCmd)}">Copy Reject</button>
              </div>
            </div>`;
          }).join('')
        : '<div class="muted" style="font-size:12px;">No pending proposals.</div>';

      bodyEl.innerHTML = `
        <div class="factory-note">Read-only <code>file://</code> mode: actions generate verified CLI commands so canonical ledger hashes remain intact.</div>
        <div class="factory-section-title mono">Pending Proposals (${pendingProps.length})</div>
        ${propHtml}
        <div class="factory-section-title mono" style="margin-top:16px;">Open / Proposed Signals (${openSigs.length})</div>
        ${sigHtml}
        <div class="factory-section-title mono" style="margin-top:18px;">Quick Command Composer</div>
        ${renderComposerHtml()}
      `;
      bindCopyButtons(bodyEl);
      bindComposer();
    }

    function renderComposerHtml() {
      return `<div class="composer-card">
        <div class="composer-row">
          <select id="cmp-kind" class="search-input" style="max-width:150px;">
            <option value="remember">remember (fact)</option>
            <option value="note">note (narrative)</option>
            <option value="signal">capture signal</option>
            <option value="sleep-pack">curate sleep-pack</option>
          </select>
          <select id="cmp-trust" class="search-input" style="max-width:120px;">
            <option value="owner">trust: owner</option>
            <option value="agent">trust: agent</option>
            <option value="external">trust: external</option>
          </select>
        </div>
        <div class="composer-row">
          <input id="cmp-a" class="search-input" type="text" placeholder="entity (e.g. owner)" />
          <input id="cmp-b" class="search-input" type="text" placeholder="predicate (e.g. city)" />
        </div>
        <input id="cmp-c" class="search-input" type="text" placeholder="value / summary / body" />
        <div id="cmp-warn" class="notice-banner notice-warn hidden">Blocked: <code>trust: external</code> cannot use <code>remember</code>. Use <code>capture signal</code> and <code>propose → review → publish</code>.</div>
        <pre class="cmd-preview"><code id="cmp-output">node tools/brepo.js remember --entity owner --predicate city --value "..."</code></pre>
        <button id="cmp-copy-btn" class="btn-primary" type="button">Copy Command</button>
      </div>`;
    }

    function bindComposer() {
      const kindEl = document.getElementById('cmp-kind');
      const trustEl = document.getElementById('cmp-trust');
      const aEl = document.getElementById('cmp-a');
      const bEl = document.getElementById('cmp-b');
      const cEl = document.getElementById('cmp-c');
      const warnEl = document.getElementById('cmp-warn');
      const outEl = document.getElementById('cmp-output');
      const copyBtn = document.getElementById('cmp-copy-btn');
      if (!kindEl) return;

      function update() {
        const k = kindEl.value;
        const trust = trustEl.value;
        const a = (aEl.value || (k === 'signal' ? 'gap' : 'owner')).trim();
        const b = (bEl.value || (k === 'signal' ? 'facts' : 'city')).trim();
        const c = (cEl.value || '...').trim();

        warnEl.classList.toggle('hidden', !(k === 'remember' && trust === 'external'));
        if (k === 'remember') {
          aEl.placeholder = 'entity (e.g. owner)';
          bEl.placeholder = 'predicate (e.g. city)';
          outEl.textContent = `node tools/brepo.js remember --entity ${a} --predicate ${b} --value ${shellQuote(c)} --trust ${trust}`;
        } else if (k === 'note') {
          aEl.placeholder = 'kind (memories|projects|profile)';
          bEl.placeholder = 'title';
          outEl.textContent = `node tools/brepo.js note --kind ${a} --title ${shellQuote(b)} --body ${shellQuote(c)}`;
        } else if (k === 'signal') {
          aEl.placeholder = 'kind (gap|friction|contradiction)';
          bEl.placeholder = 'namespace (facts|skills|guidance)';
          outEl.textContent = `node tools/brepo.js capture signal --kind ${a} --severity medium --namespace ${b} --summary ${shellQuote(c)}`;
        } else {
          outEl.textContent = 'node tools/brepo.js curate sleep-pack --emit-signals';
        }
      }

      [kindEl, trustEl, aEl, bEl, cEl].forEach(function (el) {
        el.addEventListener('input', update);
        el.addEventListener('change', update);
      });
      copyBtn.addEventListener('click', function () {
        if (kindEl.value === 'remember' && trustEl.value === 'external') {
          deps.showToast('Blocked: external claims must use signal/proposal');
          return;
        }
        deps.copyText(outEl.textContent, 'CLI command copied');
      });
      update();
    }

    function renderTimeline() {
      const items = factory.timeline || [];
      bodyEl.innerHTML = items.length
        ? items.map(function (t) {
            return `<div class="factory-card" data-open-path="${esc(t.path)}">
              <div class="factory-card-head">
                <span class="tag-badge ${t.kind === 'receipt' ? 'badge-ok' : ''}">${esc(t.kind)}${t.mode ? `:${esc(t.mode)}` : ''}</span>
                <span class="mono muted" style="font-size:10px;margin-left:auto;">${esc(t.at)}</span>
              </div>
              <div class="factory-card-title">${esc(t.summary)}</div>
              <div class="mono muted" style="font-size:11px;">${esc(t.id)}</div>
            </div>`;
          }).join('')
        : '<div class="muted" style="font-size:12px;">No events or receipts yet.</div>';
      bindCopyButtons(bodyEl);
    }

    function renderHealth() {
      const conflicts = factory.conflicts || [];
      const stale = factory.stale || [];
      const errs = lintReport.errors || [];
      const warns = lintReport.warnings || [];
      const scanCmd = 'node tools/brepo.js curate scan --emit-signals';
      const lintCmd = 'node tools/brepo.js lint --strict';

      bodyEl.innerHTML = `
        <div class="factory-card-actions" style="margin-bottom:12px;">
          <button class="btn-ghost mono" type="button" data-copy-cmd="${esc(scanCmd)}">Copy curate scan</button>
          <button class="btn-ghost mono" type="button" data-copy-cmd="${esc(lintCmd)}">Copy lint --strict</button>
        </div>
        <div class="factory-section-title mono">Lint Status: ${lintReport.ok ? 'PASS' : 'FAIL'} (_generated: ${esc(lintReport.generated_status)})</div>
        ${errs.length ? errs.map(function (e) { return `<div class="notice-banner notice-danger">${esc(e)}</div>`; }).join('') : '<div class="notice-banner">Zero schema, hash, integrity, or secret errors detected.</div>'}
        ${warns.map(function (w) { return `<div class="notice-banner notice-warn">${esc(w)}</div>`; }).join('')}
        <div class="factory-section-title mono" style="margin-top:16px;">Conflicts (${conflicts.length})</div>
        ${conflicts.length ? conflicts.map(function (c) { return `<div class="factory-card"><div class="factory-card-title">${esc(c.summary)}</div></div>`; }).join('') : '<div class="muted" style="font-size:12px;">No active conflicts.</div>'}
        <div class="factory-section-title mono" style="margin-top:16px;">Stale Knowledge (${stale.length})</div>
        ${stale.length ? stale.map(function (s) { return `<div class="factory-card"><div class="factory-card-title">${esc(s.summary)}</div></div>`; }).join('') : '<div class="muted" style="font-size:12px;">All records are fresh.</div>'}
      `;
      bindCopyButtons(bodyEl);
    }

    function renderEntities() {
      const factNodes = (data.nodes || []).filter(function (n) {
        if (n.type !== 'fact') return false;
        if (entityAsOf) {
          return window.BrepoSearch ? window.BrepoSearch.isVisibleAsOf(n, entityAsOf) : true;
        }
        return n.status === 'active';
      });

      const cards = entities.map(function (e) {
        const ef = factNodes.filter(function (f) { return f.meta && f.meta.entity === e.id; });
        const aliases = (e.aliases || []).length ? `Aliases: ${esc(e.aliases.join(', '))}` : 'No aliases';
        const forgetCmdBase = `node tools/brepo.js forget --entity ${e.id}`;
        const factsHtml = ef.length
          ? ef.map(function (f) {
              return `<div class="entity-fact" data-open-path="${esc(f.path)}">
                <div>
                  <span class="mono" style="color:var(--accent);">${esc(f.meta.predicate)}</span>
                  <span class="fact-eq">=</span>
                  <span>${esc(f.meta.value)}</span>
                  <span class="mono muted" style="font-size:10px;margin-left:6px;">[${esc(f.valid_from || '?')}..${esc(f.valid_until || '∞')})</span>
                </div>
                <button class="btn-link mono" type="button" data-copy-cmd="${esc(`${forgetCmdBase} --predicate ${f.meta.predicate} --reason "Updated"`)}">forget</button>
              </div>`;
            }).join('')
          : '<div class="muted" style="font-size:11px;">No visible facts for selected date.</div>';

        return `<div class="factory-card">
          <div class="factory-card-head">
            <strong>${esc(e.display_name)}</strong>
            <span class="tag-badge">${esc(e.kind)}</span>
            <span class="mono muted" style="font-size:10px;">${esc(e.id)}</span>
          </div>
          <div class="muted" style="font-size:12px;margin-bottom:4px;">${esc(e.summary || '')}</div>
          <div class="mono muted" style="font-size:10px;margin-bottom:8px;">${aliases}</div>
          ${factsHtml}
        </div>`;
      }).join('');

      bodyEl.innerHTML = `
        <div class="composer-row" style="margin-bottom:12px;align-items:center;">
          <label class="mono muted" for="entity-as-of" style="font-size:11px;">AS-OF DATE:</label>
          <input id="entity-as-of" class="search-input" type="date" value="${esc(entityAsOf)}" style="max-width:170px;" />
          <button id="entity-as-of-clear" class="btn-ghost mono" type="button">Today</button>
        </div>
        ${cards || '<div class="muted">No entities registered.</div>'}
      `;

      const dateInput = document.getElementById('entity-as-of');
      const clearBtn = document.getElementById('entity-as-of-clear');
      if (dateInput) {
        dateInput.addEventListener('change', function () {
          entityAsOf = dateInput.value;
          renderEntities();
        });
      }
      if (clearBtn) {
        clearBtn.addEventListener('click', function () {
          entityAsOf = '';
          renderEntities();
        });
      }
      bindCopyButtons(bodyEl);
    }

    function render() {
      renderKpis();
      tabBtns.forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-factory-tab') === subTab);
      });
      if (subTab === 'queue') renderQueue();
      else if (subTab === 'timeline') renderTimeline();
      else if (subTab === 'health') renderHealth();
      else if (subTab === 'entities') renderEntities();
    }

    tabBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        subTab = btn.getAttribute('data-factory-tab');
        render();
      });
    });

    return { render };
  }

  global.BrepoFactory = {
    renderLineageHtml,
    createFactoryController
  };
})(window);
