import { check, decode, Records, str, time, type Format } from "./records.ts";

// Positions are part of the identity. Preserve empty cells, embedded CRLF and literal formulas.
function csv(text: string, out: Records) {
  let row = 1, column = 1, field = "";
  let quoted = false, ended = false;
  function emit() {
    const cell = "R" + row + "C" + column;
    out.add({ stream: "sheet", native: cell, locator: cell, kind: "cell", body: field });
    field = "";
    ended = false;
    column++;
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; ended = true; }
    } else if (c === ",") emit();
    else if (c === "\r" || c === "\n") {
      emit();
      row++;
      column = 1;
      if (c === "\r" && text[i + 1] === "\n") i++;
    } else {
      check(!ended, "invalid CSV suffix");
      if (c === '"') { check(!field, "invalid CSV quote"); quoted = true; }
      else field += c;
    }
  }
  check(!quoted, "incomplete CSV");
  if (ended || field || column !== 1) emit();
}

function git(text: string, out: Records) {
  // git log -z --format='%H%x00%P%x00%ct%x00%B'
  const fields = text.split("\0");
  check(fields.pop() === "" && fields.length % 4 === 0, "invalid Git framing");
  const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
  for (let i = 0; i < fields.length; i += 4) {
    const native = fields[i]!;
    const parents = fields[i + 1]!.split(" ").filter(Boolean);
    const ts = fields[i + 2]!;
    check(oid.test(native) && parents.every(p => oid.test(p)) && /^\d+$/.test(ts));
    const at = time(Number(ts), true);
    check(at !== null);
    out.add({ stream: "commits", native, locator: native, kind: "commit", body: fields[i + 3],
      at, parent: parents[0], omit: parents.length > 1 ? ["relation"] : [] });
  }
}

function email(text: string, out: Records) {
  const boundary = /\r?\n\r?\n/.exec(text);
  check(boundary, "invalid email");
  const fields = new Map<string, string>();
  for (const line of text.slice(0, boundary.index).replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const at = line.indexOf(":");
    check(at > 0);
    const key = line.slice(0, at).toLowerCase();
    if (!["content-type", "content-transfer-encoding", "message-id", "date", "content-disposition"].includes(key)) continue;
    check(!fields.has(key), "duplicate mail header");
    fields.set(key, line.slice(at + 1).trim());
  }
  const type = fields.get("content-type") ?? "text/plain";
  check(/^text\/plain(?:\s*;|$)/i.test(type) && !/^attachment/i.test(fields.get("content-disposition") ?? ""),
    "plain mail only");
  const charset = /charset\s*=\s*"?([^";\s]+)/i.exec(type)?.[1]?.toLowerCase();
  check(!charset || ["utf-8", "us-ascii"].includes(charset), "unsupported charset");
  let body = text.slice(boundary.index + boundary[0].length);
  const enc = fields.get("content-transfer-encoding")?.toLowerCase() ?? "8bit";
  if (enc === "base64") {
    const compact = body.replace(/[\r\n\t ]/g, "");
    const bytes = Buffer.from(compact, "base64");
    check(bytes.toString("base64") === compact, "invalid base64");
    body = decode(bytes);
  } else if (enc === "quoted-printable") {
    check(!/[^\x00-\x7f]|=(?![0-9a-f]{2}|\r?\n)/i.test(body), "invalid quoted-printable");
    const raw = body.replace(/=\r?\n/g, "").replace(/=([0-9a-f]{2})/gi,
      (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    body = decode(Buffer.from(raw, "latin1"));
  } else check(enc === "7bit" || enc === "8bit", "unsupported mail encoding");
  out.add({ stream: "mail", native: fields.get("message-id") ?? "message", at: time(fields.get("date")),
    body, kind: "document", locator: "body" });
}

function calendar(text: string, out: Records) {
  const lines = text.replace(/\r?\n[ \t]/g, "").trimEnd().split(/\r?\n/);
  check(lines.shift() === "BEGIN:VCALENDAR" && lines.pop() === "END:VCALENDAR", "invalid calendar");
  let event: Map<string, string> | undefined;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      check(!event);
      event = new Map();
    } else if (line === "END:VEVENT") {
      check(event);
      const uid = str(event.get("UID"));
      const dt = str(event.get("DTSTART"));
      check(/^\d{8}T\d{6}Z$/.test(dt), "UTC events only");
      const at = Date.UTC(+dt.slice(0, 4), +dt.slice(4, 6) - 1, +dt.slice(6, 8),
        +dt.slice(9, 11), +dt.slice(11, 13), +dt.slice(13, 15));
      check(Number.isFinite(at) && new Date(at).toISOString().replace(/[-:]|\.000/g, "") === dt,
        "invalid event time");
      out.add({ stream: "calendar", native: uid, kind: "event", at,
        body: [...event].filter(([k]) => k !== "UID").map(([k, v]) => k + ":" + v) });
      event = undefined;
    } else if (event) {
      const split = line.indexOf(":");
      check(split > 0);
      const key = line.slice(0, split).split(";")[0]!.toUpperCase();
      check(!["RRULE", "RDATE", "EXDATE", "RECURRENCE-ID", "BEGIN", "END"].includes(key), "complex event");
      if (!["UID", "DTSTART", "SUMMARY", "DESCRIPTION", "STATUS", "SEQUENCE", "LOCATION", "DTEND"].includes(key)) continue;
      check(!event.has(key) && !line.slice(0, split).includes(";"), "unsupported event property");
      event.set(key, line.slice(split + 1));
    } else check(!line.startsWith("BEGIN:") && !line.startsWith("END:"), "unsupported calendar component");
  }
  check(!event, "incomplete event");
}

export function personal(format: Format, bytes: Buffer, out: Records) {
  const text = decode(bytes);
  if (format === "markdown") out.add({ stream: "markdown", native: "document", kind: "document",
    body: text, locator: "document" });
  else if (format === "csv") csv(text, out);
  else if (format === "git") git(text, out);
  else if (format === "eml") email(text, out);
  else calendar(text, out);
}
