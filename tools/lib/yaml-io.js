'use strict';

/**
 * Zero-dependency YAML subset parser & serializer tailored for Brepo Knowledge Factory.
 * Handles:
 *   - Scalars: null, booleans, integers/floats, single/double quoted strings, plain strings
 *   - Nested block maps (indentation-based)
 *   - Block lists (- scalar, - { ... }, - key: val multi-key objects)
 *   - Inline flow lists ([a, b, "c"]) and inline flow maps ({a: 1, b: "x"})
 *   - Literal/folded block scalars (|, |-, >, >-)
 *   - Markdown frontmatter splitting and formatting (CRLF-safe)
 */

function parseScalar(raw) {
  const s = String(raw ?? '').trim();
  if (s === '' || s === 'null' || s === '~') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;

  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    try {
      return JSON.parse(s);
    } catch (_) {
      return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
  }

  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1).replace(/''/g, "'");
  }

  // Numbers (avoid turning ISO dates or leading-zero IDs into numbers)
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }

  return s;
}

function splitTopLevel(str, delimiter) {
  const out = [];
  let cur = '';
  let quote = null;
  let escape = false;
  let depthBracket = 0;
  let depthBrace = 0;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (escape) {
      cur += ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && quote === '"') {
      cur += ch;
      escape = true;
      continue;
    }
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '[') depthBracket++;
    else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === '{') depthBrace++;
    else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);

    if (ch === delimiter && depthBracket === 0 && depthBrace === 0) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim() !== '') out.push(cur);
  return out;
}

function stripInlineComment(val) {
  let quote = null;
  let escape = false;
  let depthBracket = 0;
  let depthBrace = 0;

  for (let i = 0; i < val.length; i++) {
    const ch = val[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === '\\' && quote === '"') {
      escape = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '[') depthBracket++;
    else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === '{') depthBrace++;
    else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);

    if (ch === '#' && depthBracket === 0 && depthBrace === 0 && (i === 0 || /\s/.test(val[i - 1]))) {
      return val.slice(0, i).trimEnd();
    }
  }
  return val.trimEnd();
}

function parseFlow(str) {
  const s = str.trim();
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner, ',').map((part) => parseValue(part.trim()));
  }
  if (s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return {};
    const obj = {};
    for (const part of splitTopLevel(inner, ',')) {
      const colonIdx = findKeySeparator(part);
      if (colonIdx === -1) continue;
      const k = parseScalar(part.slice(0, colonIdx).trim());
      const v = part.slice(colonIdx + 1).trim();
      obj[String(k)] = parseValue(v);
    }
    return obj;
  }
  return parseScalar(s);
}

function findKeySeparator(line) {
  let quote = null;
  let escape = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === '\\' && quote === '"') {
      escape = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ':' && (i === line.length - 1 || /\s/.test(line[i + 1]))) {
      return i;
    }
  }
  return -1;
}

function parseValue(val) {
  const s = stripInlineComment(String(val ?? '')).trim();
  if ((s.startsWith('[') && s.endsWith(']')) || (s.startsWith('{') && s.endsWith('}'))) {
    return parseFlow(s);
  }
  return parseScalar(s);
}

function tokenizeLines(text) {
  const rawLines = String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const tokens = [];
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      tokens.push({ blank: true, raw, indent: 0, text: '' });
      continue;
    }
    const indent = raw.match(/^ */)[0].length;
    tokens.push({ blank: false, raw, indent, text: raw.slice(indent) });
  }
  return tokens;
}

function nextNonBlank(tokens, idx) {
  let i = idx;
  while (i < tokens.length && tokens[i].blank) i++;
  return i;
}

function parseBlockScalar(tokens, startIdx, baseIndent, style) {
  const chomp = style.endsWith('-') ? 'strip' : style.endsWith('+') ? 'keep' : 'clip';
  const folded = style.startsWith('>');
  const lines = [];
  let contentIndent = null;
  let i = startIdx;

  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok.blank) {
      lines.push('');
      i++;
      continue;
    }
    if (tok.indent <= baseIndent) break;
    if (contentIndent === null) contentIndent = tok.indent;
    lines.push(tok.raw.slice(Math.min(contentIndent, tok.raw.length)));
    i++;
  }

  let out;
  if (folded) {
    const paras = [];
    let buf = [];
    for (const ln of lines) {
      if (ln === '') {
        if (buf.length) {
          paras.push(buf.join(' '));
          buf = [];
        }
        paras.push('');
      } else {
        buf.push(ln);
      }
    }
    if (buf.length) paras.push(buf.join(' '));
    out = paras.join('\n');
  } else {
    out = lines.join('\n');
  }

  if (chomp === 'strip') out = out.replace(/\n+$/, '');
  else if (chomp === 'clip') out = out.replace(/\n+$/, '') + (out.length ? '\n' : '');
  return { value: out, next: i };
}

function parseNode(tokens, startIdx, minIndent) {
  const i = nextNonBlank(tokens, startIdx);
  if (i >= tokens.length || tokens[i].indent < minIndent) {
    return { value: null, next: i };
  }
  if (tokens[i].text === '-' || tokens[i].text.startsWith('- ')) {
    return parseSeq(tokens, i, tokens[i].indent);
  }
  return parseMap(tokens, i, tokens[i].indent);
}

function parseSeq(tokens, startIdx, seqIndent) {
  const arr = [];
  let i = startIdx;

  while (i < tokens.length) {
    i = nextNonBlank(tokens, i);
    if (i >= tokens.length) break;
    const tok = tokens[i];
    if (tok.indent < seqIndent) break;
    if (tok.indent !== seqIndent) break;
    if (!(tok.text === '-' || tok.text.startsWith('- '))) break;

    const rest = tok.text === '-' ? '' : tok.text.slice(2);
    const stripped = stripInlineComment(rest).trim();

    if (!stripped) {
      const child = parseNode(tokens, i + 1, seqIndent + 1);
      arr.push(child.value);
      i = child.next;
      continue;
    }

    if (stripped === '|' || stripped === '|-' || stripped === '|+' || stripped === '>' || stripped === '>-' || stripped === '>+') {
      const bs = parseBlockScalar(tokens, i + 1, seqIndent, stripped);
      arr.push(bs.value);
      i = bs.next;
      continue;
    }

    // Inline list item that starts a mapping: "- key: val"
    const sep = findKeySeparator(rest);
    const startsFlow = (stripped.startsWith('{') && stripped.endsWith('}')) || (stripped.startsWith('[') && stripped.endsWith(']'));
    if (sep !== -1 && !startsFlow && !rest.trimStart().startsWith('"') && !rest.trimStart().startsWith("'")) {
      const key = String(parseScalar(rest.slice(0, sep).trim()));
      const valRaw = stripInlineComment(rest.slice(sep + 1)).trim();
      const obj = {};
      const itemIndent = seqIndent + 2;

      if (valRaw === '|' || valRaw === '|-' || valRaw === '|+' || valRaw === '>' || valRaw === '>-' || valRaw === '>+') {
        const bs = parseBlockScalar(tokens, i + 1, seqIndent, valRaw);
        obj[key] = bs.value;
        i = bs.next;
      } else if (valRaw === '') {
        const nextIdx = nextNonBlank(tokens, i + 1);
        if (nextIdx < tokens.length && tokens[nextIdx].indent > itemIndent) {
          const child = parseNode(tokens, nextIdx, itemIndent + 1);
          obj[key] = child.value;
          i = child.next;
        } else {
          obj[key] = null;
          i++;
        }
      } else {
        obj[key] = parseValue(valRaw);
        i++;
      }

      // Check for sibling keys of the same mapping item at itemIndent
      const nextIdx = nextNonBlank(tokens, i);
      if (nextIdx < tokens.length && tokens[nextIdx].indent >= itemIndent && !(tokens[nextIdx].text === '-' || tokens[nextIdx].text.startsWith('- '))) {
        const more = parseMap(tokens, nextIdx, tokens[nextIdx].indent);
        if (more.value && typeof more.value === 'object' && !Array.isArray(more.value)) {
          Object.assign(obj, more.value);
        }
        i = more.next;
      }
      arr.push(obj);
      continue;
    }

    arr.push(parseValue(rest));
    i++;
  }

  return { value: arr, next: i };
}

function parseMap(tokens, startIdx, mapIndent) {
  const obj = {};
  let i = startIdx;

  while (i < tokens.length) {
    i = nextNonBlank(tokens, i);
    if (i >= tokens.length) break;
    const tok = tokens[i];
    if (tok.indent < mapIndent) break;
    if (tok.indent > mapIndent) break;
    if (tok.text === '-' || tok.text.startsWith('- ')) break;

    const sep = findKeySeparator(tok.text);
    if (sep === -1) {
      i++;
      continue;
    }

    const key = String(parseScalar(tok.text.slice(0, sep).trim()));
    const valPart = stripInlineComment(tok.text.slice(sep + 1)).trim();

    if (valPart === '|' || valPart === '|-' || valPart === '|+' || valPart === '>' || valPart === '>-' || valPart === '>+') {
      const bs = parseBlockScalar(tokens, i + 1, mapIndent, valPart);
      obj[key] = bs.value;
      i = bs.next;
      continue;
    }

    if (valPart === '') {
      const nextIdx = nextNonBlank(tokens, i + 1);
      if (nextIdx < tokens.length && tokens[nextIdx].indent >= mapIndent) {
        if (tokens[nextIdx].indent === mapIndent && (tokens[nextIdx].text === '-' || tokens[nextIdx].text.startsWith('- '))) {
          const seq = parseSeq(tokens, nextIdx, mapIndent);
          obj[key] = seq.value;
          i = seq.next;
          continue;
        }
        if (tokens[nextIdx].indent > mapIndent) {
          const child = parseNode(tokens, nextIdx, tokens[nextIdx].indent);
          obj[key] = child.value;
          i = child.next;
          continue;
        }
      }
      obj[key] = null;
      i++;
      continue;
    }

    obj[key] = parseValue(valPart);
    i++;
  }

  return { value: obj, next: i };
}

function parseYaml(text) {
  const s = String(text ?? '').trim();
  if (!s) return {};
  const tokens = tokenizeLines(text);
  const res = parseNode(tokens, 0, 0);
  return res.value === null ? {} : res.value;
}

function needsQuotes(str) {
  if (str === '') return true;
  if (/^(true|false|null|~|yes|no|on|off)$/i.test(str)) return true;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(str)) return true;
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return true;
  if (/[:#\[\]{},&*!|>'"%@`]/.test(str)) return true;
  if (/^\s|\s$/.test(str)) return true;
  return false;
}

function formatScalar(val) {
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'null';
  const str = String(val);
  if (str.includes('\n')) return JSON.stringify(str);
  if (needsQuotes(str)) return JSON.stringify(str);
  return str;
}

function formatKey(k) {
  const s = String(k);
  return /^[A-Za-z0-9_-]+$/.test(s) ? s : JSON.stringify(s);
}

function stringifyYaml(value, indent = 0) {
  const pad = ' '.repeat(indent);

  if (value === null || value === undefined || typeof value !== 'object') {
    return formatScalar(value);
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const allPrimitive = value.every((v) => v === null || typeof v !== 'object');
    if (allPrimitive && value.length <= 6) {
      const inline = `[${value.map((v) => formatScalar(v)).join(', ')}]`;
      if (inline.length <= 80) return inline;
    }
    const lines = [];
    for (const item of value) {
      if (item === null || typeof item !== 'object') {
        lines.push(`${pad}- ${formatScalar(item)}`);
      } else if (Array.isArray(item)) {
        if (item.length === 0) lines.push(`${pad}- []`);
        else lines.push(`${pad}-\n${stringifyYaml(item, indent + 2)}`);
      } else {
        const entries = Object.entries(item);
        if (entries.length === 0) {
          lines.push(`${pad}- {}`);
        } else {
          const [firstKey, firstVal] = entries[0];
          const firstRendered = formatEntry(firstKey, firstVal, indent + 2);
          lines.push(`${pad}- ${firstRendered.trimStart()}`);
          for (let j = 1; j < entries.length; j++) {
            const [k, v] = entries[j];
            lines.push(formatEntry(k, v, indent + 2));
          }
        }
      }
    }
    return lines.join('\n');
  }

  const entries = Object.entries(value);
  if (entries.length === 0) return '{}';
  return entries.map(([k, v]) => formatEntry(k, v, indent)).join('\n');
}

function formatEntry(key, val, indent) {
  const pad = ' '.repeat(indent);
  const fk = formatKey(key);

  if (val === null || val === undefined || typeof val !== 'object') {
    return `${pad}${fk}: ${formatScalar(val)}`;
  }
  if (Array.isArray(val)) {
    if (val.length === 0) return `${pad}${fk}: []`;
    const allPrimitive = val.every((v) => v === null || typeof v !== 'object');
    if (allPrimitive && val.length <= 6) {
      const inline = `[${val.map((v) => formatScalar(v)).join(', ')}]`;
      if (inline.length <= 80) return `${pad}${fk}: ${inline}`;
    }
    return `${pad}${fk}:\n${stringifyYaml(val, indent + 2)}`;
  }
  const keys = Object.keys(val);
  if (keys.length === 0) return `${pad}${fk}: {}`;
  return `${pad}${fk}:\n${stringifyYaml(val, indent + 2)}`;
}

function splitFrontmatter(raw) {
  const normalized = String(raw ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const match = normalized.match(/^---\n([\s\S]*?)\n---(?:\n([\s\S]*))?$/);
  if (!match) {
    return { meta: {}, body: normalized, hasFrontmatter: false };
  }
  return {
    meta: parseYaml(match[1]) || {},
    body: match[2] !== undefined ? match[2] : '',
    hasFrontmatter: true
  };
}

function formatMarkdown(meta, body) {
  const yaml = stringifyYaml(meta || {}).trimEnd();
  const cleanBody = String(body ?? '').replace(/\r\n/g, '\n').replace(/^\n+/, '').trimEnd();
  if (!cleanBody) {
    return `---\n${yaml}\n---\n`;
  }
  return `---\n${yaml}\n---\n\n${cleanBody}\n`;
}

module.exports = {
  parseScalar,
  parseYaml,
  stringifyYaml,
  splitFrontmatter,
  formatMarkdown
};
