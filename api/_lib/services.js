/* Small wrappers for Supabase (PostgREST) and Twilio, called with fetch, so there are no dependencies.
   Shared by api/*.js and scripts/*.mjs.

   Settings (Vercel environment settings, or .env on this Mac):
     SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY            the phone list (table: subscribers, see supabase/schema.sql)
     TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER
     SEND_SMS=off                                       log texts instead of sending them (local testing) */

// ---------- phone numbers ----------

const TOLL_FREE = new Set(['800', '833', '844', '855', '866', '877', '888']);

/** '(415) 555-0123', '4155550123', '+14155550123' → '+14155550123'. Returns null if it isn't a normal US number. */
export function toE164(input) {
  let d = String(input || '').replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  if (d.length !== 10) return null;
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(d)) return null;        // area code and exchange can't start with 0 or 1
  if (TOLL_FREE.has(d.slice(0, 3))) return null;              // toll-free numbers are a favourite of SMS-pumping bots
  return '+1' + d;
}

// ---------- Supabase ----------

export const supabaseReady = () => !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);

export async function db(path, { method = 'GET', body, prefer } = {}) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const r = await fetch(`${process.env.SUPABASE_URL.replace(/\/+$/, '').replace(/\/rest\/v1$/, '')}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000)
  }).catch(e => { console.error('supabase unreachable', e.cause?.code || e.message); return null; });
  if (!r) return { ok: false, status: 0, data: null, count: null };
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  const range = r.headers.get('content-range');            // with Prefer: count=exact, e.g. '0-0/412'
  return { ok: r.ok, status: r.status, data, count: range ? Number(range.split('/')[1]) : null };
}

// ---------- Twilio ----------

export const smsOff = () => process.env.SEND_SMS === 'off';

/** Sends one text. Returns { ok, sid } or { ok: false, code, message }. */
export async function sendSms(to, body) {
  if (smsOff()) {
    console.log(`[SEND_SMS=off] would text ${to}: ${body}`);
    return { ok: true, sid: 'not-sent' };
  }
  const sid = process.env.TWILIO_ACCOUNT_SID, token = process.env.TWILIO_AUTH_TOKEN;
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'),
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({ To: to, From: process.env.TWILIO_PHONE_NUMBER, Body: body }),
    signal: AbortSignal.timeout(10000)
  }).catch(e => ({ ok: false, json: async () => ({ message: String(e) }) }));
  const data = await r.json().catch(() => ({}));
  return r.ok ? { ok: true, sid: data.sid } : { ok: false, code: data.code, message: data.message };
}
