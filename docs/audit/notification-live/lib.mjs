// Helpers for the live notification run: HTTP against the local API, SQL via psql, and the
// local SMTP sink's mail.log (raw MIME) decoded into {to, subject, text}.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

export const API = 'http://127.0.0.1:4201/v1';
export const SINK = process.env.SINK_OUT ?? new URL('../sink/mail.log', import.meta.url).pathname;
const PG = ['-h', '127.0.0.1', '-U', 'beauty', '-d', 'beauty_audit_notif', '-At', '-F', '\t'];

export async function http(method, path, body, headers = {}) {
  const res = await fetch(API + path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}

export async function must(method, path, body, headers, expected) {
  const r = await http(method, path, body, headers);
  if (expected !== undefined ? r.status !== expected : r.status >= 400) {
    throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(r.body)}`);
  }
  return r.body;
}

export function sql(query) {
  return execFileSync('psql', [...PG, '-c', query], {
    env: { ...process.env, PGPASSWORD: 'beauty_local_dev' },
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'));
}

function decodeWords(s) {
  return s.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=\s*/g, (_, cs, enc, data) => {
    if (enc.toUpperCase() === 'B') return Buffer.from(data, 'base64').toString('utf8');
    const bytes = data
      .replace(/_/g, ' ')
      .replace(/=([0-9A-F]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)));
    return Buffer.from(bytes, 'latin1').toString('utf8');
  });
}

function qp(s) {
  const bytes = s
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16)));
  return Buffer.from(bytes, 'latin1').toString('utf8');
}

function headerBlock(raw) {
  const idx = raw.indexOf('\n\n');
  const head = (idx < 0 ? raw : raw.slice(0, idx)).replace(/\n[ \t]+/g, ' ');
  const body = idx < 0 ? '' : raw.slice(idx + 2);
  const headers = {};
  for (const line of head.split('\n')) {
    const m = line.match(/^([\w-]+):\s*(.*)$/);
    if (m) headers[m[1].toLowerCase()] = m[2];
  }
  return { headers, body };
}

function partText(raw) {
  const { headers, body } = headerBlock(raw);
  const type = headers['content-type'] ?? 'text/plain';
  const boundary = type.match(/boundary="?([^";]+)"?/)?.[1];
  if (boundary) {
    const parts = body.split('--' + boundary).slice(1, -1);
    for (const p of parts) {
      const t = partText(p.replace(/^\n/, ''));
      if (t !== null) return t;
    }
    return null;
  }
  if (!type.startsWith('text/plain')) return null;
  const enc = (headers['content-transfer-encoding'] ?? '').toLowerCase();
  if (enc === 'quoted-printable') return qp(body);
  if (enc === 'base64') return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8');
  return body;
}

export function mails() {
  if (!existsSync(SINK)) return [];
  return readFileSync(SINK, 'utf8')
    .split(/^=====MSG /m)
    .filter(Boolean)
    .map((chunk) => {
      const nl = chunk.indexOf('\n');
      const at = chunk.slice(0, nl);
      const raw = chunk.slice(nl + 1).replace(/^\.\./gm, '.');
      const { headers } = headerBlock(raw);
      return {
        at,
        to: decodeWords(headers.to ?? ''),
        from: decodeWords(headers.from ?? ''),
        replyTo: decodeWords(headers['reply-to'] ?? ''),
        subject: decodeWords(headers.subject ?? ''),
        messageId: headers['message-id'] ?? '',
        lang: (raw.match(/<html lang=(?:3D)?"([^"]+)"/) ?? [])[1] ?? null,
        text: partText(raw) ?? '',
      };
    });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Waits until `pred` holds for some mail delivered after index `from`. */
export async function waitMail(pred, from = 0, timeoutMs = 15000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const found = mails().slice(from).filter(pred);
    if (found.length) return found;
    if (Date.now() > end) return [];
    await sleep(300);
  }
}

/** Outbox rows for an appointment (type, status, attempts, dedupe key). */
export function outboxFor(appointmentId) {
  return sql(
    `SELECT type, status, attempts, to_char(next_attempt_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'), dedupe_key FROM notification_outbox WHERE payload->>'appointmentId' = '${appointmentId}' ORDER BY created_at, type`,
  ).map(([type, status, attempts, nextAt, key]) => ({
    type,
    status,
    attempts: +attempts,
    nextAt,
    key,
  }));
}

export const makeDue = (where = 'true') =>
  sql(
    `UPDATE notification_outbox SET next_attempt_at = now() - interval '1 second', locked_until = NULL WHERE status = 'pending' AND ${where} RETURNING id`,
  ).length;
