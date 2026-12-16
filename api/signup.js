/* The "stay in touch" form on the home page posts here.
   POST /api/signup  { name, phone_number, website }   (website = a hidden field only bots fill in)

   Adds the number to Supabase (table subscribers) and texts a welcome message from the Twilio number.
   Defences against bots pumping texts to random numbers: the hidden field, US non-toll-free numbers only,
   and nothing is texted twice to the same number. Rate limiting per IP is done by a Vercel Firewall rule
   on /api/signup (see README), so no IP addresses are stored. */

import { toE164, supabaseReady, db, sendSms } from './_lib/services.js';

const WELCOME = "slingshot is a community adventure project. we'll text you soon. STOP to opt out.";

const json = (obj, status = 200) => Response.json(obj, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (error_message, status = 400) => json({ error: true, error_message }, status);

export async function POST(request) {
  let body;
  try { body = await request.json(); } catch { return fail('error. please try again later.'); }
  if (body?.website) return json({ success: true });                       // a bot: pretend it worked

  const name = String(body?.name || '').trim();
  if (name.length < 3 || name.length > 50 || /[<>{};$]/.test(name)) return fail('enter a valid name.');
  const phone = toE164(body?.phone_number);
  if (!phone) return fail('enter a 10-digit US phone number.');

  if (!supabaseReady()) return fail('sign-ups open soon.', 503);

  const ins = await db('subscribers', {
    method: 'POST',
    prefer: 'return=minimal',
    body: { name, phone }
  });
  if (ins.status === 409) return fail('already with us.');
  if (!ins.ok) {
    console.error('supabase insert failed', ins.status, ins.data);
    return fail('error. please try again later.', 502);
  }

  const sms = await sendSms(phone, WELCOME);
  if (!sms.ok) {
    console.error('welcome text failed', phone, sms.code, sms.message);
    // keep them on the list; the next blast will reach them if the number works
  }
  return json({ success: true });
}
