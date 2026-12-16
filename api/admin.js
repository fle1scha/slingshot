/* Behind the blast page (admin.html, slingshot.wtf/admin). Every call needs the admin password.
   POST /api/admin  { password, action, body?, testToken?, confirm? }

   action 'status' → { listSize, testPhone (last 4 digits), recent: [last 5 blasts] }
   action 'test'   → texts the message to ADMIN_PHONE_NUMBER only; returns a testToken for that exact text
   action 'send'   → texts everyone on the list who hasn't opted out. Needs the testToken from a test of the
                     same text (so nothing goes out untested) and confirm: 'broadcast'.
                     The same text can't be sent to everyone twice within 12 hours.

   Settings: ADMIN_PASSWORD (12+ characters), ADMIN_PHONE_NUMBER, plus the Supabase and Twilio ones. */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { toE164, supabaseReady, db, sendSms } from './_lib/services.js';

const TEST_VALID_MS = 2 * 3600_000;
const PARALLEL = 6;

const json = (obj, status = 200) => Response.json(obj, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (error, status = 400) => json({ error }, status);

export const finalText = body => {
  const t = String(body || '').trim();
  return /STOP to opt out/i.test(t) ? t : `${t}\n\nSTOP to opt out.`;
};

const sign = (text, at) => createHmac('sha256', process.env.ADMIN_PASSWORD).update(`${at}\n${text}`).digest('base64url');
const makeToken = text => { const at = Date.now(); return `${at}.${sign(text, at)}`; };
function tokenOk(token, text) {
  const [at, mac] = String(token || '').split('.');
  if (!at || !mac || Date.now() - Number(at) > TEST_VALID_MS) return false;
  const a = Buffer.from(mac), b = Buffer.from(sign(text, at));
  return a.length === b.length && timingSafeEqual(a, b);
}

function passwordOk(given) {
  const real = process.env.ADMIN_PASSWORD || '';
  if (real.length < 12) return false;                                  // not set up (or too weak): admin stays locked
  const a = Buffer.from(String(given || '')), b = Buffer.from(real);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function everyone() {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const r = await db(`subscribers?select=phone&opted_out=eq.false&order=id&offset=${from}&limit=1000`);
    if (!r.ok) throw new Error(`supabase ${r.status}`);
    out.push(...r.data.map(x => x.phone));
    if (r.data.length < 1000) return out;
  }
}

export async function POST(request) {
  let req;
  try { req = await request.json(); } catch { return fail('bad request'); }
  if (!passwordOk(req?.password)) {
    await new Promise(r => setTimeout(r, 800));                         // slow down guessing
    return fail('wrong password', 401);
  }
  if (!supabaseReady()) return fail('Supabase is not configured', 503);
  const adminPhone = toE164(process.env.ADMIN_PHONE_NUMBER);

  if (req.action === 'status') {
    const [list, recent] = await Promise.all([
      db('subscribers?select=id&opted_out=eq.false&limit=1', { prefer: 'count=exact' }),
      db('blasts?select=id,body,status,recipients,sent,failed,created_at&order=id.desc&limit=5')
    ]);
    return json({
      listSize: list.count,
      testPhone: adminPhone ? adminPhone.slice(-4) : null,
      recent: recent.ok ? recent.data : null,                            // null = the blasts table isn't there yet
      smsOff: process.env.SEND_SMS === 'off'
    });
  }

  const text = finalText(req.body);
  if (text.length > 1000) return fail('message is too long');
  if (!String(req.body || '').trim()) return fail('write a message first');

  if (req.action === 'test') {
    if (!adminPhone) return fail('ADMIN_PHONE_NUMBER is not set', 503);
    const r = await sendSms(adminPhone, text);
    if (!r.ok) return fail(`test text failed: ${r.code || ''} ${r.message || ''}`.trim(), 502);
    return json({ ok: true, testToken: makeToken(text), sentTo: adminPhone.slice(-4) });
  }

  if (req.action === 'send') {
    if (!tokenOk(req.testToken, text)) return fail('send a test of this exact text first (tests last 2 hours)');
    if (String(req.confirm || '').trim().toLowerCase() !== 'broadcast') return fail("type 'broadcast' to confirm");

    const since = new Date(Date.now() - 12 * 3600_000).toISOString();
    const dup = await db(`blasts?select=id&body=eq.${encodeURIComponent(text)}&created_at=gte.${since}&limit=1`);
    if (!dup.ok) return fail('the blasts table is missing: run supabase/002_blasts.sql in Supabase', 503);
    if (dup.data.length) return fail('this exact text already went to everyone in the last 12 hours');

    let numbers;
    try { numbers = await everyone(); } catch { return fail('could not read the list', 502); }
    const row = await db('blasts', { method: 'POST', prefer: 'return=representation', body: { body: text, recipients: numbers.length } });
    if (!row.ok) return fail('could not record the blast', 502);
    const id = row.data[0].id;

    let sent = 0, next = 0;
    const failures = [];
    async function worker() {
      while (next < numbers.length) {
        const phone = numbers[next++];
        const r = await sendSms(phone, text);
        if (r.ok) { sent++; continue; }
        failures.push({ phone, code: r.code ?? null });
        if (r.code === 21610)                                            // they replied STOP: skip them from now on
          await db(`subscribers?phone=eq.${encodeURIComponent(phone)}`, { method: 'PATCH', body: { opted_out: true }, prefer: 'return=minimal' });
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker));

    await db(`blasts?id=eq.${id}`, {
      method: 'PATCH', prefer: 'return=minimal',
      body: { status: 'done', sent, failed: failures.length, failures, finished_at: new Date().toISOString() }
    });
    const codes = {};
    for (const f of failures) codes[f.code] = (codes[f.code] || 0) + 1;
    return json({ ok: true, recipients: numbers.length, sent, failed: failures.length, failureCodes: codes });
  }

  return fail('unknown action');
}
