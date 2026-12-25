(function (global) {
  'use strict';

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderInline(text, resolveLink) {
    let out = escapeHtml(text);

    // Inline code
    out = out.replace(/`([^`]+)`/g, '<code>$1</code>');

    // Wikilinks [[slug]] or [[slug|Label]]
    out = out.replace(/\[\[([^\]]+)\]\]/g, function (_, inner) {
      const parts = inner.split('|');
      const ref = parts[0].trim();
      const label = (parts[1] || parts[0]).trim();
      const target = resolveLink ? resolveLink(ref) : null;
      if (target) {
        return `<span class="wikilink" data-node-id="${escapeHtml(target.id)}">${escapeHtml(label)}</span>`;
      }
      return `<span class="wikilink broken">${escapeHtml(label)}</span>`;
    });

    // Markdown links [label](url)
    out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, function (_, label, url) {
      const safeUrl = /^https?:\/\//i.test(url) ? escapeHtml(url) : '#';
      return `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    });

    // Bold, italic, strikethrough
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    return out;
  }

  function isTableSep(line) {
    return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(line.trim());
  }

  function splitTableRow(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(function (c) {
      return c.trim();
    });
  }

  function renderMarkdown(md, resolveLink) {
    const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
    const html = [];
    let inCode = false;
    let codeBuf = [];
    let inList = false;

    function closeList() {
      if (inList) {
        html.push('</ul>');
        inList = false;
      }
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      if (line.trim().startsWith('```')) {
        closeList();
        if (inCode) {
          html.push(`<pre><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`);
          codeBuf = [];
          inCode = false;
        } else {
          inCode = true;
        }
        continue;
      }

      if (inCode) {
        codeBuf.push(line);
        continue;
      }

      const trimmed = line.trim();
      if (!trimmed) {
        closeList();
        continue;
      }

      // Horizontal rule
      if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
        closeList();
        html.push('<hr />');
        continue;
      }

      // Markdown table
      if (trimmed.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        closeList();
        const headers = splitTableRow(trimmed);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        i--;
        html.push('<div class="table-wrap"><table class="md-table"><thead><tr>' +
          headers.map(function (h) { return `<th>${renderInline(h, resolveLink)}</th>`; }).join('') +
          '</tr></thead><tbody>' +
          rows.map(function (row) {
            return '<tr>' + row.map(function (c) { return `<td>${renderInline(c, resolveLink)}</td>`; }).join('') + '</tr>';
          }).join('') +
          '</tbody></table></div>');
        continue;
      }

      // Headings (h1..h4)
      const heading = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (heading) {
        closeList();
        const level = heading[1].length;
        html.push(`<h${level}>${renderInline(heading[2], resolveLink)}</h${level}>`);
        continue;
      }

      // Blockquote
      if (trimmed.startsWith('> ')) {
        closeList();
        html.push(`<blockquote>${renderInline(trimmed.slice(2), resolveLink)}</blockquote>`);
        continue;
      }

      // Unordered or ordered list
      const listMatch = trimmed.match(/^[-*]\s+(.+)$/) || trimmed.match(/^\d+\.\s+(.+)$/);
      if (listMatch) {
        if (!inList) {
          html.push('<ul>');
          inList = true;
        }
        html.push(`<li>${renderInline(listMatch[1], resolveLink)}</li>`);
        continue;
      }

      closeList();
      html.push(`<p>${renderInline(trimmed, resolveLink)}</p>`);
    }

    closeList();
    if (inCode && codeBuf.length) {
      html.push(`<pre><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`);
    }
    return html.join('\n');
  }

  function renderRecordHeader(node) {
    if (!node) return '';
    const badges = [];
    badges.push(`<span class="tag-badge badge-plane">${escapeHtml(node.plane)}</span>`);
    badges.push(`<span class="tag-badge">${escapeHtml(node.type)}</span>`);
    if (node.status) {
      const sCls = node.status === 'active' || node.status === 'accepted' || node.status === 'published'
        ? 'badge-ok'
        : (node.status === 'superseded' || node.status === 'retracted' || node.status === 'rejected' ? 'badge-warn' : '');
      badges.push(`<span class="tag-badge ${sCls}">${escapeHtml(node.status)}</span>`);
    }
    if (node.trust) {
      const tCls = node.trust === 'external' ? 'badge-warn' : '';
      badges.push(`<span class="tag-badge ${tCls}">trust:${escapeHtml(node.trust)}</span>`);
    }
    if (node.sensitivity === 'private') {
      badges.push('<span class="tag-badge tag-private">private</span>');
    }
    if (node.pinned) {
      badges.push('<span class="tag-badge badge-ok">pinned</span>');
    }

    let banners = '';
    if (node.plane === 'sources' || node.trust === 'external') {
      banners += '<div class="notice-banner notice-warn"><strong>UNTRUSTED DATA:</strong> Source/external evidence cannot be promoted straight via <code>remember</code>. Use the proposal &amp; review gate.</div>';
    } else if (node.type === 'note' && node.authoritative === false) {
      banners += '<div class="notice-banner"><strong>NON-AUTHORITATIVE NOTE:</strong> Narrative context only. Canonical facts live in <code>knowledge/facts/</code>.</div>';
    }
    if (node.status === 'superseded' || node.status === 'retracted') {
      banners += `<div class="notice-banner notice-warn"><strong>HISTORICAL (${escapeHtml(node.status.toUpperCase())}):</strong> Valid window <code>${escapeHtml(node.valid_from || '?')}</code> → <code>${escapeHtml(node.valid_until || '?')}</code>.</div>`;
    }

    let factMeta = '';
    if (node.type === 'fact' && node.meta) {
      const conf = node.confidence !== null && node.confidence !== undefined ? Number(node.confidence) : null;
      const confHtml = conf !== null && !Number.isNaN(conf)
        ? `<div class="conf-row"><span class="mono muted">conf ${(conf * 100).toFixed(0)}%</span><div class="conf-track"><div class="conf-fill" style="width:${Math.max(0, Math.min(100, conf * 100))}%"></div></div></div>`
        : '';
      factMeta = `<div class="fact-meta-card">
        <div class="mono muted">${escapeHtml(node.meta.entity || '')}.${escapeHtml(node.meta.predicate || '')}</div>
        <div class="fact-value">${escapeHtml(node.meta.value || '')}</div>
        <div class="mono muted" style="font-size:11px;">[${escapeHtml(node.valid_from || '?')}, ${escapeHtml(node.valid_until || '∞')})</div>
        ${confHtml}
      </div>`;
    } else if (node.type === 'project' && node.meta) {
      const m = node.meta;
      const todos = Array.isArray(m.todos) ? m.todos : [];
      const done = todos.filter(function (t) { return t.status === 'done'; }).length;
      factMeta = `<div class="fact-meta-card">
        <div class="mono muted">${escapeHtml(m.category || '')} · ${escapeHtml(m.ownership || '')} · ${escapeHtml(m.priority || '')} · privacy:${escapeHtml(m.privacy_mode || 'standard')}</div>
        <div class="fact-value">${escapeHtml(node.title)}</div>
        <div class="mono muted" style="font-size:11px;">Todos: ${done}/${todos.length} · Target: ${escapeHtml((m.schedule && m.schedule.target_date) || 'none')}</div>
      </div>`;
    }

    return `<div class="record-header">
      <div class="record-badges">${badges.join('')}</div>
      ${banners}
      ${factMeta}
    </div>`;
  }

  function buildJsonNode(key, value) {
    const keyHtml = key !== null ? `<span class="json-key">"${escapeHtml(key)}"</span>: ` : '';
    if (value === null) {
      return `<div>${keyHtml}<span class="json-bool">null</span></div>`;
    }
    if (typeof value === 'string') {
      return `<div>${keyHtml}<span class="json-str">"${escapeHtml(value)}"</span></div>`;
    }
    if (typeof value === 'number') {
      return `<div>${keyHtml}<span class="json-num">${value}</span></div>`;
    }
    if (typeof value === 'boolean') {
      return `<div>${keyHtml}<span class="json-bool">${value}</span></div>`;
    }
    if (Array.isArray(value)) {
      const items = value.map(function (item, idx) { return buildJsonNode(idx, item); }).join('');
      return `<details open><summary>${keyHtml}[${value.length}]</summary>${items}</details>`;
    }
    const keys = Object.keys(value);
    const children = keys.map(function (k) { return buildJsonNode(k, value[k]); }).join('');
    return `<details open><summary>${keyHtml}{${keys.length}}</summary>${children}</details>`;
  }

  function renderJSON(jsonStr) {
    try {
      const parsed = JSON.parse(jsonStr);
      return `<div class="json-tree">${buildJsonNode(null, parsed)}</div>`;
    } catch (_) {
      return `<pre><code>${escapeHtml(jsonStr)}</code></pre>`;
    }
  }

  function renderHTMLFrame(relPath) {
    return `<iframe class="html-frame" sandbox="allow-scripts" src="${escapeHtml(relPath)}" title="${escapeHtml(relPath)}"></iframe>`;
  }

  global.BrepoParser = {
    escapeHtml,
    renderMarkdown,
    renderRecordHeader,
    renderJSON,
    renderHTMLFrame
  };
})(window);
