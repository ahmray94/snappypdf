import { sanitizeHtml } from "./htmlSanitize";
import { parseMsgBytes } from "./msgParser";

export interface ParsedEmlAttachment {
  filename: string;
  contentType: string;
  bytes: Uint8Array;
  size: number;
}

export interface ParsedEml {
  kind: "eml";
  sourceFormat?: "eml" | "msg";
  subject: string;
  from: string;
  to: string;
  cc: string;
  date: string;
  htmlBody: string | null;
  textBody: string;
  attachments: ParsedEmlAttachment[];
}

export interface ParsedIcsEvent {
  summary: string;
  start: string;
  end: string;
  location: string;
  organizer: string;
  attendees: string[];
  status: string;
  description: string;
}

export interface ParsedIcs {
  kind: "ics";
  events: ParsedIcsEvent[];
}

export interface ParsedVcfContact {
  fullName: string;
  organization: string;
  title: string;
  phones: Array<{ label: string; value: string }>;
  emails: Array<{ label: string; value: string }>;
  addresses: string[];
  website: string;
  note: string;
}

export interface ParsedVcf {
  kind: "vcf";
  contacts: ParsedVcfContact[];
}

export type ParsedOutlookItem = ParsedEml | ParsedIcs | ParsedVcf;

function decodeTextWithCharset(bytes: Uint8Array, charset = "utf-8"): string {
  const norm = charset.trim().toLowerCase().replace(/["']/g, "");
  try {
    return new TextDecoder(norm || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function base64ToUint8(b64: string): Uint8Array {
  let clean = b64.replace(/[^A-Za-z0-9+/=]/g, "");
  // Strip any stray '=' padding characters that appear before the end
  const firstEq = clean.indexOf("=");
  if (firstEq >= 0) {
    const trailingEq = clean.slice(firstEq).replace(/[^=]/g, "");
    clean = clean.slice(0, firstEq) + trailingEq;
  }
  // Remove excess padding then re-pad to a multiple of 4
  clean = clean.replace(/=+$/, "");
  const rem = clean.length % 4;
  if (rem === 1) {
    // Truncate single dangling base64 char that cannot decode a full byte
    clean = clean.slice(0, -1);
  } else if (rem > 1) {
    clean += "===".slice(0, 4 - rem);
  }
  if (!clean) return new Uint8Array(0);
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function latin1ToBytes(str: string): Uint8Array {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
  return out;
}

export function decodeQuotedPrintableToBytes(input: string): Uint8Array {
  const unfolded = input.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < unfolded.length; i++) {
    if (
      unfolded[i] === "=" &&
      i + 2 < unfolded.length &&
      /^[0-9A-Fa-f]{2}$/.test(unfolded.slice(i + 1, i + 3))
    ) {
      bytes.push(parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(unfolded.charCodeAt(i) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

export function decodeQuotedPrintable(input: string, charset = "utf-8"): string {
  return decodeTextWithCharset(decodeQuotedPrintableToBytes(input), charset);
}

/**
 * Decodes RFC 2047 encoded header words: =?charset?B?...?= and =?charset?Q?...?=
 */
export function decodeMimeHeaderValue(raw: string): string {
  if (!raw) return "";
  // Collapse whitespace strictly between adjacent encoded words per RFC 2047 §6.2
  const collapsed = raw.replace(/(\?=)\s+(=\?)/g, "$1$2");
  return collapsed.replace(
    /=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g,
    (_m, charset: string, encoding: string, payload: string) => {
      try {
        if (encoding.toUpperCase() === "B") {
          return decodeTextWithCharset(base64ToUint8(payload), charset);
        }
        return decodeQuotedPrintable(payload.replace(/_/g, " "), charset);
      } catch {
        return _m;
      }
    }
  );
}

function splitHeaderAndBody(raw: string): { headerText: string; bodyText: string } {
  const crlfIdx = raw.indexOf("\r\n\r\n");
  const lfIdx = raw.indexOf("\n\n");
  if (crlfIdx >= 0 && (lfIdx < 0 || crlfIdx < lfIdx)) {
    return { headerText: raw.slice(0, crlfIdx), bodyText: raw.slice(crlfIdx + 4) };
  }
  if (lfIdx >= 0) {
    return { headerText: raw.slice(0, lfIdx), bodyText: raw.slice(lfIdx + 2) };
  }
  return { headerText: raw, bodyText: "" };
}

function parseHeaders(headerText: string): Map<string, string> {
  const map = new Map<string, string>();
  const unfolded = headerText.replace(/\r?\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (!map.has(key)) {
      map.set(key, val);
    } else {
      map.set(key, `${map.get(key)}, ${val}`);
    }
  }
  return map;
}

function extractHeaderParam(headerVal: string, paramName: string): string | null {
  const re = new RegExp(`;\\s*${paramName}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, "i");
  const m = headerVal.match(re);
  if (!m) return null;
  return (m[1] ?? m[2] ?? "").trim();
}

function decodePartBody(rawBody: string, transferEncoding: string): Uint8Array {
  const enc = transferEncoding.trim().toLowerCase();
  if (enc === "base64") {
    try {
      return base64ToUint8(rawBody);
    } catch {
      return latin1ToBytes(rawBody);
    }
  }
  if (enc === "quoted-printable") {
    return decodeQuotedPrintableToBytes(rawBody);
  }
  return latin1ToBytes(rawBody);
}

const MAX_MIME_DEPTH = 16;
const MAX_MIME_PARTS = 250;

function splitMultipart(body: string, boundary: string, maxParts = MAX_MIME_PARTS): string[] {
  if (!boundary) return [];
  const delim = `--${boundary}`;
  const parts: string[] = [];
  let cursor = body.indexOf(delim);
  while (cursor >= 0 && parts.length < maxParts) {
    const afterDelim = cursor + delim.length;
    if (body.slice(afterDelim, afterDelim + 2) === "--") break;
    const lineEnd = body.indexOf("\n", afterDelim);
    const start = lineEnd >= 0 ? lineEnd + 1 : afterDelim;
    const next = body.indexOf(delim, start);
    if (next < 0) {
      parts.push(body.slice(start).replace(/\r?\n$/, ""));
      break;
    }
    parts.push(body.slice(start, next).replace(/\r?\n$/, ""));
    cursor = next;
  }
  return parts;
}

export function parseEmlBytes(bytes: Uint8Array): ParsedEml {
  const rawLatin1 = new TextDecoder("iso-8859-1").decode(bytes);
  const { headerText, bodyText } = splitHeaderAndBody(rawLatin1);
  const headers = parseHeaders(headerText);

  let htmlBody: string | null = null;
  let textBody = "";
  const attachments: ParsedEmlAttachment[] = [];
  let partsVisited = 0;

  const visitPart = (partHeaders: Map<string, string>, partBody: string, depth: number) => {
    if (depth > MAX_MIME_DEPTH || partsVisited >= MAX_MIME_PARTS) return;
    partsVisited++;

    const ctRaw = partHeaders.get("content-type") || "text/plain; charset=utf-8";
    const ctBase = ctRaw.split(";")[0].trim().toLowerCase();
    const dispRaw = partHeaders.get("content-disposition") || "";
    const dispBase = dispRaw.split(";")[0].trim().toLowerCase();
    const encoding = partHeaders.get("content-transfer-encoding") || "7bit";
    const charset = extractHeaderParam(ctRaw, "charset") || "utf-8";

    if (ctBase.startsWith("multipart/")) {
      const boundary = extractHeaderParam(ctRaw, "boundary");
      if (boundary && depth < MAX_MIME_DEPTH) {
        const remaining = MAX_MIME_PARTS - partsVisited;
        if (remaining > 0) {
          for (const sub of splitMultipart(partBody, boundary, remaining)) {
            if (partsVisited >= MAX_MIME_PARTS) break;
            const split = splitHeaderAndBody(sub);
            visitPart(parseHeaders(split.headerText), split.bodyText, depth + 1);
          }
        }
        return;
      }
      return;
    }

    const dispName = extractHeaderParam(dispRaw, "filename");
    const ctName = extractHeaderParam(ctRaw, "name");
    const rawFilename = dispName || ctName;
    const filename = rawFilename ? decodeMimeHeaderValue(rawFilename) : "";

    const isAttachment =
      dispBase === "attachment" ||
      (Boolean(filename) && ctBase !== "text/plain" && ctBase !== "text/html");

    const decodedBytes = decodePartBody(partBody, encoding);

    if (isAttachment || (!ctBase.startsWith("text/") && filename)) {
      attachments.push({
        filename: filename || `attachment_${attachments.length + 1}`,
        contentType: ctBase || "application/octet-stream",
        bytes: decodedBytes,
        size: decodedBytes.byteLength,
      });
      return;
    }

    if (ctBase === "text/html") {
      const decodedHtml = decodeTextWithCharset(decodedBytes, charset);
      htmlBody = sanitizeHtml(decodedHtml);
    } else if (ctBase === "text/plain") {
      const decodedTxt = decodeTextWithCharset(decodedBytes, charset);
      textBody = textBody ? `${textBody}\n\n${decodedTxt}` : decodedTxt;
    }
  };

  visitPart(headers, bodyText, 0);

  return {
    kind: "eml",
    subject: decodeMimeHeaderValue(headers.get("subject") || "(No Subject)"),
    from: decodeMimeHeaderValue(headers.get("from") || ""),
    to: decodeMimeHeaderValue(headers.get("to") || ""),
    cc: decodeMimeHeaderValue(headers.get("cc") || ""),
    date: decodeMimeHeaderValue(headers.get("date") || ""),
    htmlBody,
    textBody: textBody.trim(),
    attachments,
  };
}

function unfoldRfcLines(raw: string): string[] {
  return raw
    .replace(/\r?\n[ \t]/g, "")
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean);
}

function unescapeIcsText(val: string): string {
  return val
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

function formatIcsDate(raw: string): string {
  const m = raw.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/);
  if (!m) return raw;
  const [, y, mo, d, h, mi, , isUtc] = m;
  if (!h) {
    const dt = new Date(Number(y), Number(mo) - 1, Number(d));
    return dt.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }
  if (isUtc) {
    const dt = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi || "0")));
    return dt.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }
  const dt = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi || "0"));
  return dt.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function cleanMailto(val: string): string {
  return val.replace(/^mailto:/i, "").trim();
}

export function parseIcsBytes(bytes: Uint8Array): ParsedIcs {
  const raw = new TextDecoder("utf-8").decode(bytes);
  const lines = unfoldRfcLines(raw);
  const events: ParsedIcsEvent[] = [];
  let cur: ParsedIcsEvent | null = null;

  for (const line of lines) {
    const upper = line.toUpperCase();
    if (upper === "BEGIN:VEVENT") {
      cur = {
        summary: "",
        start: "",
        end: "",
        location: "",
        organizer: "",
        attendees: [],
        status: "",
        description: "",
      };
      continue;
    }
    if (upper === "END:VEVENT") {
      if (cur) {
        if (!cur.summary) cur.summary = "Untitled Calendar Event";
        events.push(cur);
        cur = null;
      }
      continue;
    }
    if (!cur) continue;

    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const keyPart = line.slice(0, colon);
    const valPart = line.slice(colon + 1);
    const keyName = keyPart.split(";")[0].toUpperCase();

    if (keyName === "SUMMARY") cur.summary = unescapeIcsText(valPart);
    else if (keyName === "DTSTART") cur.start = formatIcsDate(valPart);
    else if (keyName === "DTEND") cur.end = formatIcsDate(valPart);
    else if (keyName === "LOCATION") cur.location = unescapeIcsText(valPart);
    else if (keyName === "STATUS") cur.status = valPart.trim();
    else if (keyName === "DESCRIPTION") cur.description = unescapeIcsText(valPart);
    else if (keyName === "ORGANIZER") {
      const cn = keyPart.match(/CN=(?:"([^"]*)"|([^;]+))/i);
      const email = cleanMailto(valPart);
      cur.organizer = cn ? `${(cn[1] || cn[2]).trim()} <${email}>` : email;
    } else if (keyName === "ATTENDEE") {
      const cn = keyPart.match(/CN=(?:"([^"]*)"|([^;]+))/i);
      const email = cleanMailto(valPart);
      cur.attendees.push(cn ? `${(cn[1] || cn[2]).trim()} <${email}>` : email);
    }
  }

  return { kind: "ics", events };
}

function decodeVcfValue(keyPart: string, rawVal: string): string {
  const isQp = /ENCODING=QUOTED-PRINTABLE/i.test(keyPart);
  const charsetMatch = keyPart.match(/CHARSET=([^;]+)/i);
  const charset = charsetMatch ? charsetMatch[1].trim() : "utf-8";
  const decoded = isQp ? decodeQuotedPrintable(rawVal, charset) : rawVal;
  return decoded.replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";").trim();
}

function parseVcfLabel(keyPart: string, fallback: string): string {
  const typeMatches = Array.from(keyPart.matchAll(/TYPE=([^;:]+)/gi)).map((m) =>
    m[1].replace(/,/g, " ").trim()
  );
  const parts = keyPart
    .split(";")
    .slice(1)
    .filter((p) => !/^(CHARSET|ENCODING|VALUE|PREF)=/i.test(p))
    .map((p) => p.replace(/^TYPE=/i, "").trim())
    .filter((p) => p && !/^PREF$/i.test(p));
  const raw = (parts.length > 0 ? parts : typeMatches).join(" / ");
  if (!raw) return fallback;
  return raw
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

export function parseVcfBytes(bytes: Uint8Array): ParsedVcf {
  const raw = new TextDecoder("utf-8").decode(bytes);
  const lines = unfoldRfcLines(raw);
  const contacts: ParsedVcfContact[] = [];
  let cur: ParsedVcfContact | null = null;

  for (const line of lines) {
    const upper = line.toUpperCase();
    if (upper === "BEGIN:VCARD") {
      cur = {
        fullName: "",
        organization: "",
        title: "",
        phones: [],
        emails: [],
        addresses: [],
        website: "",
        note: "",
      };
      continue;
    }
    if (upper === "END:VCARD") {
      if (cur) {
        if (!cur.fullName) cur.fullName = cur.organization || "Unnamed Contact";
        contacts.push(cur);
        cur = null;
      }
      continue;
    }
    if (!cur) continue;

    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const keyPart = line.slice(0, colon);
    const valPart = line.slice(colon + 1);
    const keyName = keyPart.split(";")[0].toUpperCase();

    if (keyName === "FN") {
      cur.fullName = decodeVcfValue(keyPart, valPart);
    } else if (keyName === "N" && !cur.fullName) {
      const segs = valPart.split(";").map((s) => decodeVcfValue(keyPart, s));
      const full = [segs[1], segs[0]].filter(Boolean).join(" ").trim();
      if (full) cur.fullName = full;
    } else if (keyName === "ORG") {
      cur.organization = decodeVcfValue(keyPart, valPart).replace(/;/g, " • ");
    } else if (keyName === "TITLE") {
      cur.title = decodeVcfValue(keyPart, valPart);
    } else if (keyName === "TEL") {
      const value = decodeVcfValue(keyPart, valPart);
      if (value) cur.phones.push({ label: parseVcfLabel(keyPart, "Phone"), value });
    } else if (keyName === "EMAIL") {
      const value = decodeVcfValue(keyPart, valPart);
      if (value) cur.emails.push({ label: parseVcfLabel(keyPart, "Email"), value });
    } else if (keyName === "ADR") {
      const formatted = valPart
        .split(";")
        .map((s) => decodeVcfValue(keyPart, s))
        .filter(Boolean)
        .join(", ");
      if (formatted) cur.addresses.push(formatted);
    } else if (keyName === "URL") {
      cur.website = decodeVcfValue(keyPart, valPart);
    } else if (keyName === "NOTE") {
      cur.note = decodeVcfValue(keyPart, valPart);
    }
  }

  return { kind: "vcf", contacts };
}

export function parseOutlookBytes(bytes: Uint8Array, filename: string): ParsedOutlookItem {
  const ext = filename.split(".").pop()?.toLowerCase() || "";
  if (ext === "msg") return parseMsgBytes(bytes);
  if (ext === "ics") return parseIcsBytes(bytes);
  if (ext === "vcf") return parseVcfBytes(bytes);
  return parseEmlBytes(bytes);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function outlookItemToPlainText(item: ParsedOutlookItem): string {
  if (item.kind === "eml") {
    const lines = [
      `Subject: ${item.subject}`,
      item.from ? `From: ${item.from}` : "",
      item.to ? `To: ${item.to}` : "",
      item.cc ? `Cc: ${item.cc}` : "",
      item.date ? `Date: ${item.date}` : "",
      item.attachments.length > 0
        ? `Attachments: ${item.attachments.map((a) => a.filename).join(", ")}`
        : "",
      "",
      item.textBody || "(HTML email content)",
    ].filter((l, i) => i >= 6 || Boolean(l));
    return lines.join("\n").trim();
  }
  if (item.kind === "ics") {
    return item.events
      .map((ev) =>
        [
          `Event: ${ev.summary}`,
          ev.start ? `Start: ${ev.start}` : "",
          ev.end ? `End: ${ev.end}` : "",
          ev.location ? `Location: ${ev.location}` : "",
          ev.organizer ? `Organizer: ${ev.organizer}` : "",
          ev.attendees.length ? `Attendees: ${ev.attendees.join(", ")}` : "",
          ev.description ? `\n${ev.description}` : "",
        ]
          .filter(Boolean)
          .join("\n")
      )
      .join("\n\n---\n\n");
  }
  return item.contacts
    .map((c) =>
      [
        c.fullName,
        [c.title, c.organization].filter(Boolean).join(" — "),
        ...c.phones.map((p) => `${p.label}: ${p.value}`),
        ...c.emails.map((e) => `${e.label}: ${e.value}`),
        ...c.addresses.map((a) => `Address: ${a}`),
        c.website ? `Website: ${c.website}` : "",
        c.note ? `Note: ${c.note}` : "",
      ]
        .filter(Boolean)
        .join("\n")
    )
    .join("\n\n---\n\n");
}

export function outlookItemToHtml(item: ParsedOutlookItem): string {
  if (item.kind === "eml") {
    const body = item.htmlBody
      ? item.htmlBody
      : `<p>${escapeHtml(item.textBody).replace(/\r?\n/g, "<br/>")}</p>`;
    const attRow =
      item.attachments.length > 0
        ? `<tr><th>Attachments:</th><td>${escapeHtml(item.attachments.map((a) => a.filename).join(", "))}</td></tr>`
        : "";
    return sanitizeHtml(`
      <h1>${escapeHtml(item.subject)}</h1>
      <table><tbody>
        ${item.from ? `<tr><th>From:</th><td>${escapeHtml(item.from)}</td></tr>` : ""}
        ${item.to ? `<tr><th>To:</th><td>${escapeHtml(item.to)}</td></tr>` : ""}
        ${item.cc ? `<tr><th>Cc:</th><td>${escapeHtml(item.cc)}</td></tr>` : ""}
        ${item.date ? `<tr><th>Date:</th><td>${escapeHtml(item.date)}</td></tr>` : ""}
        ${attRow}
      </tbody></table>
      <hr/>
      ${body}
    `);
  }

  if (item.kind === "ics") {
    return sanitizeHtml(
      item.events
        .map(
          (ev) => `
          <h1>${escapeHtml(ev.summary)}</h1>
          <table><tbody>
            ${ev.start ? `<tr><th>Start:</th><td>${escapeHtml(ev.start)}</td></tr>` : ""}
            ${ev.end ? `<tr><th>End:</th><td>${escapeHtml(ev.end)}</td></tr>` : ""}
            ${ev.location ? `<tr><th>Location:</th><td>${escapeHtml(ev.location)}</td></tr>` : ""}
            ${ev.organizer ? `<tr><th>Organizer:</th><td>${escapeHtml(ev.organizer)}</td></tr>` : ""}
            ${ev.status ? `<tr><th>Status:</th><td>${escapeHtml(ev.status)}</td></tr>` : ""}
            ${ev.attendees.length ? `<tr><th>Attendees:</th><td>${escapeHtml(ev.attendees.join(", "))}</td></tr>` : ""}
          </tbody></table>
          ${ev.description ? `<h3>Details</h3><p>${escapeHtml(ev.description).replace(/\n/g, "<br/>")}</p>` : ""}
        `
        )
        .join("<hr/>")
    );
  }

  return sanitizeHtml(
    item.contacts
      .map(
        (c) => `
        <h1>${escapeHtml(c.fullName)}</h1>
        ${c.title || c.organization ? `<p><strong>${escapeHtml([c.title, c.organization].filter(Boolean).join(" — "))}</strong></p>` : ""}
        <table><tbody>
          ${c.phones.map((p) => `<tr><th>${escapeHtml(p.label)}:</th><td>${escapeHtml(p.value)}</td></tr>`).join("")}
          ${c.emails.map((e) => `<tr><th>${escapeHtml(e.label)}:</th><td>${escapeHtml(e.value)}</td></tr>`).join("")}
          ${c.addresses.map((a) => `<tr><th>Address:</th><td>${escapeHtml(a)}</td></tr>`).join("")}
          ${c.website ? `<tr><th>Website:</th><td>${escapeHtml(c.website)}</td></tr>` : ""}
        </tbody></table>
        ${c.note ? `<p><em>${escapeHtml(c.note).replace(/\n/g, "<br/>")}</em></p>` : ""}
      `
      )
      .join("<hr/>")
  );
}
