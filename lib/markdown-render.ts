function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderInline(line: string): string {
  let out = escapeHtml(line);
  // Protect inline code spans first
  const codeSpans: string[] = [];
  out = out.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeSpans.length;
    codeSpans.push(`<code class="md-inline-code">${code}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');

  out = out.replace(/\u0000CODE(\d+)\u0000/g, (_m, idxStr: string) => codeSpans[Number(idxStr)] ?? '');
  return out;
}

function highlightCode(rawCode: string): string {
  const escaped = escapeHtml(rawCode);
  return escaped.replace(
    /(\/\/[^\n]*|#[^\n]*)|(&quot;(?:\\.|[^&\n])*?&quot;\s*:)|(&quot;(?:\\.|[^&\n])*?&quot;|'(?:\\.|[^'\n])*?')|\b(true|false|null|undefined|const|let|var|function|return|import|export|from|async|await|if|else|for|while|new|try|catch|throw|interface|type)\b|\b(\d+(?:\.\d+)?)\b/g,
    (
      match,
      comment?: string,
      jsonKey?: string,
      str?: string,
      kw?: string,
      num?: string,
    ) => {
      if (comment) return `<span class="tok-cmt">${comment}</span>`;
      if (jsonKey) return `<span class="tok-key">${jsonKey}</span>`;
      if (str) return `<span class="tok-str">${str}</span>`;
      if (kw) return `<span class="tok-kw">${kw}</span>`;
      if (num) return `<span class="tok-num">${num}</span>`;
      return match;
    },
  );
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed);
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

/** XSS-safe Markdown-to-HTML renderer supporting tables, blockquotes, headings, lists, and fenced code blocks. */
export function renderMarkdownToHtml(markdown: string): string {
  const lines = markdown.replaceAll('\r\n', '\n').split('\n');
  const html: string[] = [];
  let inCodeBlock = false;
  let codeLang = '';
  let codeLines: string[] = [];
  let listType: 'ul' | 'ol' | null = null;

  const closeList = () => {
    if (listType) {
      html.push(`</${listType}>`);
      listType = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (trimmed.startsWith('```')) {
      closeList();
      if (inCodeBlock) {
        const langText = codeLang ? escapeHtml(codeLang) : 'code';
        const rawCode = codeLines.join('\n');
        const isRecipeJson =
          rawCode.includes('"specVersion"') && rawCode.includes('"tools"') && rawCode.includes('"match"');
        const installBtn = isRecipeJson
          ? '<button type="button" class="md-code-copy md-code-install">Install WebMCP</button>'
          : '';
        html.push(
          `<div class="md-code-wrap"><div class="md-code-header"><span class="md-code-lang">${langText}</span><div class="md-code-actions">${installBtn}<button type="button" class="md-code-copy md-code-copy-btn">Copy</button></div></div><pre class="md-code"><code>${highlightCode(rawCode)}</code></pre></div>`,
        );
        codeLines = [];
        codeLang = '';
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
        codeLang = trimmed.slice(3).trim();
      }
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(rawLine);
      continue;
    }

    if (!trimmed) {
      closeList();
      continue;
    }

    // Markdown Table: header line + separator line
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      closeList();
      const headers = splitTableRow(trimmed);
      i += 1; // skip separator
      const bodyRows: string[][] = [];
      while (i + 1 < lines.length && lines[i + 1].trim().includes('|') && !lines[i + 1].trim().startsWith('```')) {
        i += 1;
        bodyRows.push(splitTableRow(lines[i]));
      }
      const headHtml = headers.map((h) => `<th>${renderInline(h)}</th>`).join('');
      const bodyHtml = bodyRows
        .map((row) => `<tr>${headers.map((_, colIdx) => `<td>${renderInline(row[colIdx] ?? '')}</td>`).join('')}</tr>`)
        .join('');
      html.push(`<div class="md-table-wrap"><table class="data-table"><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></div>`);
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      closeList();
      html.push('<hr class="md-hr"/>');
      continue;
    }

    if (trimmed.startsWith('>')) {
      closeList();
      const quoteLines: string[] = [trimmed.replace(/^>\s?/, '')];
      while (i + 1 < lines.length && lines[i + 1].trim().startsWith('>')) {
        i += 1;
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
      }
      html.push(`<blockquote class="md-quote">${quoteLines.map(renderInline).join('<br/>')}</blockquote>`);
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      closeList();
      const level = Math.min(headingMatch[1].length + 2, 6);
      html.push(`<h${level} class="md-h">${renderInline(headingMatch[2])}</h${level}>`);
      continue;
    }

    const ulMatch = /^[-*+]\s+(.+)$/.exec(trimmed);
    if (ulMatch) {
      if (listType !== 'ul') {
        closeList();
        listType = 'ul';
        html.push('<ul class="md-list">');
      }
      html.push(`<li>${renderInline(ulMatch[1])}</li>`);
      continue;
    }

    const olMatch = /^\d+\.\s+(.+)$/.exec(trimmed);
    if (olMatch) {
      if (listType !== 'ol') {
        closeList();
        listType = 'ol';
        html.push('<ol class="md-list">');
      }
      html.push(`<li>${renderInline(olMatch[1])}</li>`);
      continue;
    }

    closeList();
    html.push(`<p class="md-p">${renderInline(trimmed)}</p>`);
  }

  closeList();
  if (inCodeBlock && codeLines.length > 0) {
    html.push(`<div class="md-code-wrap"><pre class="md-code"><code>${escapeHtml(codeLines.join('\n'))}</code></pre></div>`);
  }

  return html.join('');
}
