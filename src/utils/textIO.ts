import { getExtension } from "./tauriBridge";

const SKIP_DESTINATIONS = new Set([
  "fonttbl",
  "colortbl",
  "stylesheet",
  "info",
  "pict",
  "object",
  "header",
  "footer",
  "headerl",
  "headerr",
  "headerf",
  "footerl",
  "footerr",
  "footerf",
  "footnote",
  "listtable",
  "listoverridetable",
  "revtbl",
  "rsidtbl",
  "generator",
  "themedata",
  "colorschememapping",
  "latentstyles",
  "datastore",
  "xmlnstbl",
]);

export function rtfToPlainText(rtf: string): string {
  if (!rtf.trimStart().startsWith("{\\rtf")) return rtf;

  const out: string[] = [];
  const stack: Array<{ uc: number; skip: boolean }> = [];
  let uc = 1;
  let skip = false;
  let i = 0;
  const len = rtf.length;
  const wordRe = /([a-zA-Z]+)(-?\d+)? ?/y;

  while (i < len) {
    const ch = rtf[i];
    if (ch === "{") {
      stack.push({ uc, skip });
      i++;
      continue;
    }
    if (ch === "}") {
      const prev = stack.pop();
      if (prev) {
        uc = prev.uc;
        skip = prev.skip;
      }
      i++;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      i++;
      continue;
    }
    if (ch === "\\") {
      i++;
      if (i >= len) break;
      const next = rtf[i];

      // Ignorable destination \*
      if (next === "*") {
        skip = true;
        i++;
        continue;
      }

      // Escaped literal characters
      if (next === "\\" || next === "{" || next === "}") {
        if (!skip) out.push(next);
        i++;
        continue;
      }

      // Non-breaking space or hyphen or newline
      if (next === "~") {
        if (!skip) out.push(" ");
        i++;
        continue;
      }
      if (next === "_") {
        if (!skip) out.push("-");
        i++;
        continue;
      }
      if (next === "\r" || next === "\n") {
        if (!skip) out.push("\n");
        i++;
        continue;
      }

      // Hex escape \'hh
      if (next === "'") {
        const hex = rtf.slice(i + 1, i + 3);
        const code = parseInt(hex, 16);
        if (!skip && !isNaN(code)) {
          out.push(String.fromCharCode(code));
        }
        i += 3;
        continue;
      }

      // Control word (sticky regex avoids O(N^2) substring slicing on large RTF files)
      wordRe.lastIndex = i;
      const wordMatch = wordRe.exec(rtf);
      if (wordMatch) {
        const word = wordMatch[1];
        const param = wordMatch[2] !== undefined ? parseInt(wordMatch[2], 10) : undefined;
        i += wordMatch[0].length;

        if (SKIP_DESTINATIONS.has(word)) {
          skip = true;
          continue;
        }
        if (word === "uc" && param !== undefined) {
          uc = Math.max(0, param);
          continue;
        }
        if (skip) continue;

        if (word === "par" || word === "line") {
          out.push("\n");
        } else if (word === "tab") {
          out.push("\t");
        } else if (word === "emdash") {
          out.push("—");
        } else if (word === "endash") {
          out.push("–");
        } else if (word === "lquote") {
          out.push("‘");
        } else if (word === "rquote") {
          out.push("’");
        } else if (word === "ldblquote") {
          out.push("“");
        } else if (word === "rdblquote") {
          out.push("”");
        } else if (word === "bullet") {
          out.push("•");
        } else if (word === "u" && param !== undefined) {
          const codePoint = param < 0 ? param + 65536 : param;
          out.push(String.fromCharCode(codePoint));
          // Skip uc fallback chars
          let skipped = 0;
          while (skipped < uc && i < len) {
            if (rtf[i] === "\\" && rtf[i + 1] === "'") {
              i += 4;
            } else if (rtf[i] === "{" || rtf[i] === "}") {
              break;
            } else {
              i++;
            }
            skipped++;
          }
        }
        continue;
      }

      i++;
      continue;
    }

    if (!skip) out.push(ch);
    i++;
  }

  return out.join("").replace(/\n{3,}/g, "\n\n").trimEnd();
}

export function plainTextToRtf(text: string): string {
  let body = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const code = text.charCodeAt(i);
    if (ch === "\\") body += "\\\\";
    else if (ch === "{") body += "\\{";
    else if (ch === "}") body += "\\}";
    else if (ch === "\r") continue;
    else if (ch === "\n") body += "\\par\n";
    else if (ch === "\t") body += "\\tab ";
    else if (code > 127) body += `\\u${code > 32767 ? code - 65536 : code}?`;
    else body += ch;
  }
  return `{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fswiss\\fcharset0 Segoe UI;}}\n\\viewkind4\\uc1\\pard\\f0\\fs22 ${body}\n}`;
}

export function decodeTextBytes(bytes: Uint8Array, filename: string): string {
  const raw = new TextDecoder("utf-8", { fatal: false }).decode(bytes).replace(/^\uFEFF/, "");
  if (getExtension(filename) === "rtf") {
    return rtfToPlainText(raw);
  }
  return raw;
}

export function encodeTextBytes(text: string, filename: string): Uint8Array {
  const payload = getExtension(filename) === "rtf" ? plainTextToRtf(text) : text;
  return new TextEncoder().encode(payload);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInlineMarkdown(line: string): string {
  let out = escapeHtml(line);
  // Inline code
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  // Bold + Italic
  out = out.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  out = out.replace(/_([^_]+)_/g, "<em>$1</em>");
  out = out.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  // Links [text](url) — allow http/https/mailto only
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return out;
}

export function markdownToHtml(md: string): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const html: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (/^```/.test(line.trim())) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        codeLines.push(escapeHtml(lines[i]));
        i++;
      }
      i++;
      html.push(`<pre><code>${codeLines.join("\n")}</code></pre>`);
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(line.trim())) {
      html.push("<hr />");
      i++;
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (hMatch) {
      const lvl = Math.min(6, hMatch[1].length);
      html.push(`<h${lvl}>${renderInlineMarkdown(hMatch[2])}</h${lvl}>`);
      i++;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        qLines.push(renderInlineMarkdown(lines[i].replace(/^>\s?/, "")));
        i++;
      }
      html.push(`<blockquote>${qLines.join("<br />")}</blockquote>`);
      continue;
    }

    // Table (header | sep | body)
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(lines[i + 1])
    ) {
      const splitCells = (row: string) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = splitCells(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        bodyRows.push(splitCells(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInlineMarkdown(h)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${bodyRows
        .map((r) => `<tr>${r.map((c) => `<td>${renderInlineMarkdown(c)}</td>`).join("")}</tr>`)
        .join("")}</tbody>`;
      html.push(`<table>${thead}${tbody}</table>`);
      continue;
    }

    // Unordered list / checklist
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*[-*+]\s+/, "");
        const checkMatch = content.match(/^\[(x|X| )\]\s+(.*)$/);
        if (checkMatch) {
          const checked = checkMatch[1].toLowerCase() === "x";
          items.push(
            `<li style="list-style:none;margin-left:-16px;"><input type="checkbox" disabled ${
              checked ? "checked" : ""
            } style="margin-right:6px;" />${renderInlineMarkdown(checkMatch[2])}</li>`
          );
        } else {
          items.push(`<li>${renderInlineMarkdown(content)}</li>`);
        }
        i++;
      }
      html.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*\d+\.\s+/, "");
        items.push(`<li>${renderInlineMarkdown(content)}</li>`);
        i++;
      }
      html.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Paragraph
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,6}\s|>\s?|```|[-*+]\s|\d+\.\s|(\*{3,}|-{3,}|_{3,})\s*$)/.test(lines[i])
    ) {
      pLines.push(renderInlineMarkdown(lines[i]));
      i++;
    }
    if (pLines.length === 0) {
      pLines.push(renderInlineMarkdown(lines[i]));
      i++;
    }
    html.push(`<p>${pLines.join("<br />")}</p>`);
  }

  return html.join("\n") || "<p></p>";
}
