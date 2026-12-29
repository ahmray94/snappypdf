export interface SanitizeHtmlOptions {
  /** Allow read-only disabled checkboxes (e.g. Markdown task lists). */
  allowCheckboxes?: boolean;
}

const BLOCKED_TAGS = new Set([
  "script",
  "iframe",
  "object",
  "embed",
  "style",
  "link",
  "meta",
  "form",
  "base",
  "svg",
  "math",
  "template",
  "noscript",
  "audio",
  "video",
  "source",
  "textarea",
  "select",
  "button",
  "applet",
  "frame",
  "frameset",
]);

const BLOCKED_ATTRS = new Set([
  "srcdoc",
  "formaction",
  "xlink:href",
  "action",
  "background",
  "dynsrc",
  "lowsrc",
  "ping",
  "poster",
  "data",
  "codebase",
  "classid",
  "usemap",
  "is",
]);

function normalizeProtocolCheck(value: string): string {
  // Remove ASCII control characters and whitespace that browsers ignore in URL schemes
  return value.replace(/[\u0000-\u0020\u007F]+/g, "").toLowerCase();
}

export function sanitizeInlineStyle(styleValue: string): string {
  if (!styleValue) return "";
  // Strip CSS comments so obfuscated tokens like u/*x*/rl(...) cannot evade filtering
  const uncommented = styleValue.replace(/\/\*[\s\S]*?\*\//g, "");
  const safeParts: string[] = [];
  for (const decl of uncommented.split(";")) {
    const trimmed = decl.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (
      lower.includes("url(") ||
      lower.includes("expression(") ||
      lower.includes("javascript:") ||
      lower.includes("vbscript:") ||
      lower.includes("@import") ||
      lower.includes("behavior:") ||
      lower.includes("-moz-binding")
    ) {
      continue;
    }
    safeParts.push(trimmed);
  }
  return safeParts.join("; ");
}

/**
 * Sanitizes untrusted HTML from .docx, Markdown, RTF, or clipboard paste
 * before assigning to innerHTML / dangerouslySetInnerHTML.
 */
export function sanitizeHtml(rawHtml: string, options: SanitizeHtmlOptions = {}): string {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawHtml || "<p></p>", "text/html");

  // Remove blocked tags completely (including descendants)
  for (const tag of BLOCKED_TAGS) {
    doc.body.querySelectorAll(tag).forEach((el) => el.remove());
  }

  // Filter <input> elements
  doc.body.querySelectorAll("input").forEach((el) => {
    const inputType = (el.getAttribute("type") || "").trim().toLowerCase();
    if (!options.allowCheckboxes || inputType !== "checkbox") {
      el.remove();
      return;
    }
    const isChecked = el.hasAttribute("checked");
    const safeStyle = sanitizeInlineStyle(el.getAttribute("style") || "");
    for (const attr of Array.from(el.attributes)) {
      el.removeAttribute(attr.name);
    }
    el.setAttribute("type", "checkbox");
    el.setAttribute("disabled", "");
    if (isChecked) el.setAttribute("checked", "");
    if (safeStyle) el.setAttribute("style", safeStyle);
  });

  // Clean attributes on all remaining elements
  doc.body.querySelectorAll("*").forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const rawVal = attr.value;

      if (name.startsWith("on") || BLOCKED_ATTRS.has(name)) {
        el.removeAttribute(attr.name);
        continue;
      }

      if (name === "href") {
        const normalized = normalizeProtocolCheck(rawVal);
        if (!/^(https?:\/\/|mailto:|#)/i.test(normalized)) {
          el.removeAttribute(attr.name);
        }
        continue;
      }

      if (name === "src") {
        const normalized = normalizeProtocolCheck(rawVal);
        if (!/^data:image\/(png|jpeg|jpg|gif|bmp|webp);base64,/i.test(normalized)) {
          el.removeAttribute(attr.name);
        }
        continue;
      }

      if (name === "style") {
        const cleaned = sanitizeInlineStyle(rawVal);
        if (cleaned) el.setAttribute("style", cleaned);
        else el.removeAttribute(attr.name);
        continue;
      }
    }

    if (el.tagName === "A" && el.getAttribute("target") === "_blank") {
      el.setAttribute("rel", "noopener noreferrer");
    }
  });

  return doc.body.innerHTML || "<p></p>";
}
