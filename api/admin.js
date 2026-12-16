/* Behind the blast page (admin.html, slingshot.wtf/admin). Every call needs the admin password.
   POST /api/admin  { password, action, body?, testToken?, confirm? }

   action 'status' → { listSize, testPhone (last 4 digits), recent: [last 5 blasts] }
   action 'test'   → texts the message to ADMIN_PHONE_NUMBER only; returns a testToken for that exact text
   action 'send'   → texts everyone on the list who hasn't opted out. Needs the testToken from a test of the
                     same text (so nothing goes out untested) and confirm: 'broadcast'.
                     The same text can't be sent to everyone twice within 12 hours.

   Settings: ADMIN_PASSWORD (12+ characters), ADMIN_PHONE_NUMBER, plus the Supabase and Twilio ones. */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { toE164, sendSms } from './_lib/services.js';
import { getStore, usesRealList } from './_lib/store.js';

const DEV_MAX_RECIPIENTS = 5;   // outside production a send to more numbers than this is refused, whatever the list says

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

export async function POST(request) {
  let req;
  try { req = await request.json(); } catch { return fail('bad request'); }
  if (!passwordOk(req?.password)) {
    await new Promise(r => setTimeout(r, 800));                         // slow down guessing
    return fail('wrong password', 401);
  }
  const store = getStore();
  if (!store) return fail('the list is not configured (Supabase settings missing)', 503);
  const adminPhone = toE164(process.env.ADMIN_PHONE_NUMBER);

  if (req.action === 'status') {
    const [listSize, recent] = await Promise.all([store.activeCount(), store.recentBlasts()]);
    return json({
      listSize,
      testPhone: adminPhone ? adminPhone.slice(-4) : null,
      recent,                                                            // null = the blast_log table isn't there yet
      store: store.kind,                                                 // 'memory' = a preview: pretend list, nothing saved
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

    const dup = await store.sentRecently(text, 12);
    if (dup === null) return fail('the blast_log table is missing: run supabase/002_blast_log.sql in Supabase', 503);
    if (dup) return fail('this exact text already went to everyone in the last 12 hours');

    let numbers;
    try { numbers = await store.activePhones(); } catch { return fail('could not read the list', 502); }
    if (!usesRealList() && numbers.length > DEV_MAX_RECIPIENTS)
      return fail(`dev safety: this isn't production, and the list has ${numbers.length} numbers (max ${DEV_MAX_RECIPIENTS})`);
    const id = await store.startBlast(text, numbers.length);
    if (!id) return fail('could not record the blast', 502);

    let sent = 0, next = 0;
    const failures = [];
    async function worker() {
      while (next < numbers.length) {
        const phone = numbers[next++];
        const r = await sendSms(phone, text);
        if (r.ok) { sent++; continue; }
        failures.push({ phone, code: r.code ?? null });
        if (r.code === 21610) await store.markOptedOut(phone);           // they replied STOP: skip them from now on
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker));

    await store.finishBlast(id, { sent, failures });
    const codes = {};
    for (const f of failures) codes[f.code] = (codes[f.code] || 0) + 1;
    return json({ ok: true, recipients: numbers.length, sent, failed: failures.length, failureCodes: codes });
  }

  return fail('unknown action');
}
