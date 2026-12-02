function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replaceAll('"', '""')}"`;
  }
  return str;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Convert any tool execution result into clean, copy-ready Markdown. */
export function formatResultAsMarkdown(result: unknown): string {
  if (result === null || result === undefined) return '_No data_';
  if (typeof result === 'string' || typeof result === 'number' || typeof result === 'boolean') {
    return String(result);
  }

  if (Array.isArray(result)) {
    if (result.length === 0) return '_Empty list_';
    if (result.every(isRecord)) {
      const headers = Array.from(new Set(result.flatMap((row) => Object.keys(row))));
      const headerLine = `| ${headers.join(' | ')} |`;
      const sepLine = `| ${headers.map(() => '---').join(' | ')} |`;
      const rows = result.map((row) => {
        const cells = headers.map((h) => {
          const val = row[h];
          const text = val === null || val === undefined ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val);
          return text.replaceAll('\n', ' ').replaceAll('|', '\\|');
        });
        return `| ${cells.join(' | ')} |`;
      });
      return [headerLine, sepLine, ...rows].join('\n');
    }
    return result.map((item) => `- ${typeof item === 'object' ? JSON.stringify(item) : String(item)}`).join('\n');
  }

  if (isRecord(result)) {
    return Object.entries(result)
      .map(([k, v]) => {
        if (Array.isArray(v)) {
          return `### ${k}\n\n${formatResultAsMarkdown(v)}`;
        }
        if (isRecord(v)) {
          return `### ${k}\n\n${Object.entries(v)
            .map(([sk, sv]) => `- **${sk}**: ${sv === null || sv === undefined ? '' : String(sv)}`)
            .join('\n')}`;
        }
        return `- **${k}**: ${v === null || v === undefined ? '' : String(v)}`;
      })
      .join('\n\n');
  }

  return String(result);
}

/** Convert array-of-objects or key-value object into UTF-8 CSV (with BOM for Excel). */
export function formatResultAsCsv(result: unknown): string {
  if (Array.isArray(result) && result.length > 0 && result.every(isRecord)) {
    const headers = Array.from(new Set(result.flatMap((row) => Object.keys(row))));
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...result.map((row) => headers.map((h) => escapeCsvCell(row[h])).join(',')),
    ];
    return `\uFEFF${lines.join('\n')}`;
  }

  if (isRecord(result)) {
    const lines = ['Key,Value', ...Object.entries(result).map(([k, v]) => `${escapeCsvCell(k)},${escapeCsvCell(v)}`)];
    return `\uFEFF${lines.join('\n')}`;
  }

  return `\uFEFFValue\n${escapeCsvCell(result)}`;
}
