import { Fragment, useMemo, type ReactNode } from 'react';
import { TableScroll } from '../../components/TableScroll';
import { MAX_README_BYTES, safeHttpUrl, truncateUtf8Bytes } from './resources';

const MAX_DEPTH = 6;
const CONTROL_CHARS = /[\u0000-\u001F\u007F]/;
const RESERVED_IDS = new Set(['project-select', 'theme-select', 'root']);

function safeMarkdownHref(raw: string): { href: string; external: boolean } | null {
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHARS.test(trimmed)) return null;
  if (trimmed.startsWith('#')) {
    const fragment = trimmed.slice(1);
    if (!fragment || /\s/.test(fragment)) return null;
    return { href: trimmed, external: false };
  }
  const external = safeHttpUrl(trimmed);
  return external ? { href: external, external: true } : null;
}

function slugifyHeading(text: string, used: Map<string, number>): string {
  const base =
    text
      .toLowerCase()
      .replace(/[`*_~[\]()]/g, '')
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-') || 'section';
  let candidate = RESERVED_IDS.has(base) ? `readme-${base}` : base;
  const count = used.get(candidate) ?? 0;
  used.set(candidate, count + 1);
  if (count > 0) candidate = `${candidate}-${count + 1}`;
  return candidate;
}

function findClosingParen(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === '\\' && i + 1 < text.length) {
      i++;
      continue;
    }
    if (text[i] === '(') depth++;
    else if (text[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findClosingBracket(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    if (text[i] === '\\' && i + 1 < text.length) {
      i++;
      continue;
    }
    if (text[i] === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i) {
        i = end;
        continue;
      }
    }
    if (text[i] === '[') depth++;
    else if (text[i] === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseInline(text: string, depth = 0): ReactNode[] {
  if (!text) return [];
  if (depth >= MAX_DEPTH) return [text];

  const nodes: ReactNode[] = [];
  let buf = '';
  let key = 0;
  const flush = () => {
    if (buf) {
      nodes.push(buf);
      buf = '';
    }
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i];

    // 1. Backslash escape
    if (ch === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!|<>]/.test(text[i + 1])) {
      buf += text[i + 1];
      i += 2;
      continue;
    }

    // 2. Inline code span (highest precedence so code is never parsed as links/emphasis)
    if (ch === '`') {
      let ticks = 1;
      while (text[i + ticks] === '`') ticks++;
      const delim = '`'.repeat(ticks);
      const end = text.indexOf(delim, i + ticks);
      if (end !== -1) {
        flush();
        const rawCode = text.slice(i + ticks, end);
        const code =
          rawCode.length >= 2 && rawCode.startsWith(' ') && rawCode.endsWith(' ') && rawCode.trim()
            ? rawCode.slice(1, -1)
            : rawCode;
        nodes.push(<code key={key++}>{code}</code>);
        i = end + ticks;
        continue;
      }
    }

    // 3. Markdown image: never render <img> or perform network fetches; render alt text safely
    if (ch === '!' && text[i + 1] === '[') {
      const closeBracket = findClosingBracket(text, i + 1);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = findClosingParen(text, closeBracket + 1);
        if (closeParen !== -1) {
          const alt = text.slice(i + 2, closeBracket).trim();
          buf += alt || '[image]';
          i = closeParen + 1;
          continue;
        }
      }
    }

    // 4. Link [label](href)
    if (ch === '[') {
      const closeBracket = findClosingBracket(text, i);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = findClosingParen(text, closeBracket + 1);
        if (closeParen !== -1) {
          const label = text.slice(i + 1, closeBracket);
          const rawTarget = text.slice(closeBracket + 2, closeParen).trim();
          // Strip optional title after whitespace
          const hrefPart = rawTarget.split(/\s+/)[0].replace(/^<|>$/g, '');
          const safe = safeMarkdownHref(hrefPart);
          flush();
          const children = parseInline(label, depth + 1);
          if (safe) {
            nodes.push(
              safe.external ? (
                <a key={key++} href={safe.href} target="_blank" rel="noopener noreferrer">
                  {children}
                </a>
              ) : (
                <a key={key++} href={safe.href}>
                  {children}
                </a>
              ),
            );
          } else {
            nodes.push(<span key={key++}>{children}</span>);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // 5. Strong (**text** or __text__)
    if (
      (ch === '*' && text[i + 1] === '*') ||
      (ch === '_' &&
        text[i + 1] === '_' &&
        (i === 0 || !/[A-Za-z0-9]/.test(text[i - 1])) &&
        i + 2 < text.length &&
        !/\s/.test(text[i + 2]))
    ) {
      const delim = ch + ch;
      let searchFrom = i + 2;
      let end = -1;
      while (searchFrom < text.length) {
        const idx = text.indexOf(delim, searchFrom);
        if (idx === -1) break;
        const validClose =
          idx > i + 2 &&
          !/\s/.test(text[idx - 1]) &&
          (ch === '*' || idx + 2 === text.length || !/[A-Za-z0-9]/.test(text[idx + 2]));
        if (validClose) {
          end = idx;
          break;
        }
        searchFrom = idx + 1;
      }
      if (end > i + 2) {
        flush();
        nodes.push(<strong key={key++}>{parseInline(text.slice(i + 2, end), depth + 1)}</strong>);
        i = end + 2;
        continue;
      }
    }

    // 6. Emphasis (*text* or _text_)
    if (ch === '*' || (ch === '_' && (i === 0 || /\s/.test(text[i - 1])))) {
      const end = text.indexOf(ch, i + 1);
      if (end > i + 1 && !/\s/.test(text[i + 1]) && !/\s/.test(text[end - 1])) {
        flush();
        nodes.push(<em key={key++}>{parseInline(text.slice(i + 1, end), depth + 1)}</em>);
        i = end + 1;
        continue;
      }
    }

    buf += ch;
    i++;
  }

  flush();
  return nodes;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      cur += '|';
      i++;
      continue;
    }
    if (trimmed[i] === '|') {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += trimmed[i];
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function renderBlocks(
  lines: string[],
  usedSlugs: Map<string, number>,
  depth = 0,
): ReactNode[] {
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1][0];
      const fenceLen = fenceMatch[1].length;
      const codeLines: string[] = [];
      i++;
      while (i < lines.length) {
        const closeRe = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`);
        if (closeRe.test(lines[i])) {
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      blocks.push(
        <pre key={key++} className="md-code-block">
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // ATX Heading (# to ######)
    const headingMatch = line.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const rawText = headingMatch[2];
      const id = slugifyHeading(rawText, usedSlugs);
      const content = parseInline(rawText);
      const Tag = (`h${Math.min(level + 1, 6)}` as 'h2' | 'h3' | 'h4' | 'h5' | 'h6');
      blocks.push(
        <Tag key={key++} id={id}>
          {content}
        </Tag>,
      );
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s{0,3}(?:-\s*-\s*-[\s-]*|\*\s*\*\s*\*[\s*]*|_\s*_\s*_[\s_]*)$/.test(line)) {
      blocks.push(<hr key={key++} />);
      i++;
      continue;
    }

    // Blockquote
    if (/^\s{0,3}>\s?/.test(line) && depth < MAX_DEPTH) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s{0,3}>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote key={key++}>{renderBlocks(quoteLines, usedSlugs, depth + 1)}</blockquote>,
      );
      continue;
    }

    // Pipe table (header + separator)
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headerCells = splitTableRow(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        bodyRows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push(
        <TableScroll key={key++} label="README table">
          <table className="md-table">
            <thead>
              <tr>
                {headerCells.map((cell, ci) => (
                  <th key={ci} scope="col">
                    {parseInline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bodyRows.map((row, ri) => (
                <tr key={ri}>
                  {headerCells.map((_, ci) => (
                    <td key={ci}>{parseInline(row[ci] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>,
      );
      continue;
    }

    // Unordered or ordered list
    const ulMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
    const olMatch = line.match(/^(\s*)\d+\.\s+(.*)$/);
    if (ulMatch || olMatch) {
      const ordered = Boolean(olMatch);
      const baseIndent = (ulMatch ? ulMatch[1] : olMatch![1]).length;
      const itemRe = ordered ? /^(\s*)\d+\.\s+(.*)$/ : /^(\s*)[-*+]\s+(.*)$/;
      const items: string[][] = [];

      while (i < lines.length) {
        const cur = lines[i];
        if (!cur.trim()) break;
        const m = cur.match(itemRe);
        if (m && m[1].length === baseIndent) {
          items.push([m[2]]);
          i++;
          continue;
        }
        // Nested indented line belonging to the last item
        const indentMatch = cur.match(/^(\s+)\S/);
        if (indentMatch && indentMatch[1].length > baseIndent && items.length > 0) {
          items[items.length - 1].push(cur.slice(Math.min(indentMatch[1].length, baseIndent + 2)));
          i++;
          continue;
        }
        break;
      }

      const ListTag = ordered ? 'ol' : 'ul';
      blocks.push(
        <ListTag key={key++} className="md-list">
          {items.map((itemLines, idx) => {
            const [first, ...rest] = itemLines;
            return (
              <li key={idx}>
                {parseInline(first)}
                {rest.length > 0 && depth < MAX_DEPTH && (
                  <Fragment>{renderBlocks(rest, usedSlugs, depth + 1)}</Fragment>
                )}
              </li>
            );
          })}
        </ListTag>,
      );
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      if (
        !cur.trim() ||
        /^\s{0,3}(`{3,}|~{3,})/.test(cur) ||
        /^\s{0,3}#{1,6}\s+/.test(cur) ||
        /^\s{0,3}>\s?/.test(cur) ||
        /^\s*[-*+]\s+/.test(cur) ||
        /^\s*\d+\.\s+/.test(cur) ||
        (cur.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(cur.trim());
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push(<p key={key++}>{parseInline(paraLines.join(' '))}</p>);
    } else {
      blocks.push(<p key={key++}>{parseInline(line)}</p>);
      i++;
    }
  }

  return blocks;
}

export function Markdown({ content }: { content: string }) {
  const rendered = useMemo(() => {
    const safe = truncateUtf8Bytes(content, MAX_README_BYTES).text;
    const normalized = safe.replace(/\r\n?/g, '\n');
    const usedSlugs = new Map<string, number>();
    return renderBlocks(normalized.split('\n'), usedSlugs);
  }, [content]);

  return <div className="md-body">{rendered}</div>;
}
