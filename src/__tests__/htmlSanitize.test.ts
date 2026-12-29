import { describe, expect, it } from "vitest";
import { sanitizeHtml, sanitizeInlineStyle } from "../utils/htmlSanitize";

describe("sanitizeHtml", () => {
  it("strips script, iframe, svg, object, embed, form, and style tags completely", () => {
    const dirty = [
      "<p>Hello <b>World</b></p>",
      "<script>alert('xss')</script>",
      "<iframe srcdoc='<script>alert(1)</script>'></iframe>",
      "<svg onload='alert(2)'><script>alert(3)</script></svg>",
      "<object data='javascript:alert(4)'></object>",
      "<embed src='evil.swf'>",
      "<style>body{background:url(https://evil.test/x)}</style>",
      "<form action='https://evil.test'><input type='text' name='pw'></form>",
    ].join("");

    const clean = sanitizeHtml(dirty);
    expect(clean).toContain("<p>Hello <b>World</b></p>");
    expect(clean.toLowerCase()).not.toContain("<script");
    expect(clean.toLowerCase()).not.toContain("<iframe");
    expect(clean.toLowerCase()).not.toContain("<svg");
    expect(clean.toLowerCase()).not.toContain("<object");
    expect(clean.toLowerCase()).not.toContain("<embed");
    expect(clean.toLowerCase()).not.toContain("<style");
    expect(clean.toLowerCase()).not.toContain("<form");
    expect(clean.toLowerCase()).not.toContain("<input");
    expect(clean).not.toContain("alert(");
  });

  it("strips inline event handlers and dangerous URL protocols including obfuscated schemes", () => {
    const dirty = [
      `<img src="data:image/png;base64,iVBORw0KGgo=" onerror="alert(1)" onload="alert(2)">`,
      `<img src="data:image/svg+xml;base64,PHN2Zz4=">`,
      `<img src="https://tracker.evil/pixel.png">`,
      `<a href="javascript:alert(1)">bad1</a>`,
      `<a href="  ja\tva\nscript:alert(2)">bad2</a>`,
      `<a href="https://example.com" target="_blank">good</a>`,
      `<a href="mailto:test@example.com">mail</a>`,
    ].join("");

    const clean = sanitizeHtml(dirty);
    expect(clean).toContain('src="data:image/png;base64,iVBORw0KGgo="');
    expect(clean).not.toContain("onerror");
    expect(clean).not.toContain("onload");
    expect(clean).not.toContain("svg+xml");
    expect(clean).not.toContain("tracker.evil");
    expect(clean).not.toContain("javascript:");
    expect(clean).toContain('href="https://example.com"');
    expect(clean).toContain('rel="noopener noreferrer"');
    expect(clean).toContain('href="mailto:test@example.com"');
  });

  it("sanitizes inline CSS against url(), expression(), @import, and comment obfuscation", () => {
    expect(
      sanitizeInlineStyle(
        "color: #112233; background: u/*bypass*/rl(https://evil.test/x); width: expression(alert(1)); font-weight: bold"
      )
    ).toBe("color: #112233; font-weight: bold");
  });

  it("only allows read-only disabled checkboxes when allowCheckboxes is true", () => {
    const html = `<ul><li><input type="checkbox" checked onclick="alert(1)"> Done</li><li><input type="text" value="x"></li></ul>`;
    const strict = sanitizeHtml(html);
    expect(strict).not.toContain("<input");

    const md = sanitizeHtml(html, { allowCheckboxes: true });
    expect(md).toContain('type="checkbox"');
    expect(md).toContain("disabled");
    expect(md).toContain("checked");
    expect(md).not.toContain("onclick");
    expect(md).not.toContain('type="text"');
  });
});
