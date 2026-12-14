(function (global) {
  'use strict';

  function escapeHtml(str) {
    return String(str)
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

    // Bold and italic
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');

    return out;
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

      // Headings
      const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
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
      const items = value.map((item, idx) => buildJsonNode(idx, item)).join('');
      return `<details open><summary>${keyHtml}[${value.length}]</summary>${items}</details>`;
    }
    const keys = Object.keys(value);
    const children = keys.map((k) => buildJsonNode(k, value[k])).join('');
    return `<details open><summary>${keyHtml}{${keys.length}}</summary>${children}</details>`;
  }

  function renderJSON(jsonStr) {
    try {
      const parsed = JSON.parse(jsonStr);
      return `<div class="json-tree">${buildJsonNode(null, parsed)}</div>`;
    } catch (err) {
      return `<pre><code>${escapeHtml(jsonStr)}</code></pre>`;
    }
  }

  function renderHTMLFrame(relPath) {
    return `<iframe class="html-frame" sandbox="allow-scripts" src="${escapeHtml(relPath)}" title="${escapeHtml(relPath)}"></iframe>`;
  }

  global.BrepoParser = {
    escapeHtml,
    renderMarkdown,
    renderJSON,
    renderHTMLFrame
  };
})(window);
