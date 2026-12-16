/* Text everyone on the list. Runs on this Mac, reading settings from .env.

   node --env-file=.env scripts/blast.mjs "the message"            → everyone (asks you to type 'broadcast' first)
   node --env-file=.env scripts/blast.mjs --file message.txt        → message from a file
   node --env-file=.env scripts/blast.mjs -n 4155550123 "the message"   → one number only (a test)
   add --dry-run to see who would get it without sending anything

   "STOP to opt out." is added to the end if the message doesn't already say it.
   Anyone who has replied STOP (Twilio error 21610) is marked opted_out and skipped from then on. */

import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { toE164, supabaseReady, db, sendSms } from '../api/_lib/services.js';

const args = process.argv.slice(2);
const flag = f => { const i = args.indexOf(f); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v ?? ''; };
const dryRun = args.includes('--dry-run'); if (dryRun) args.splice(args.indexOf('--dry-run'), 1);
const file = flag('--file');
const only = flag('-n');

let text = file ? (await readFile(file, 'utf8')).trim() : args.join(' ').trim();
if (!text) { console.error('No message. Usage: node --env-file=.env scripts/blast.mjs "the message"'); process.exit(1); }
if (!/STOP to opt out/i.test(text)) text += '\n\nSTOP to opt out.';

for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_PHONE_NUMBER'])
  if (!process.env[k] && !dryRun) { console.error(`${k} is missing from .env`); process.exit(1); }

async function everyone() {
  if (!supabaseReady()) { console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing from .env'); process.exit(1); }
  const out = [];
  for (let from = 0; ; from += 1000) {
    const r = await db(`subscribers?select=phone&opted_out=eq.false&order=id&offset=${from}&limit=1000`);
    if (!r.ok) { console.error('Could not read the list from Supabase:', r.status, r.data); process.exit(1); }
    out.push(...r.data.map(x => x.phone));
    if (r.data.length < 1000) return out;
  }
}

let numbers;
if (only !== null) {
  const p = toE164(only);
  if (!p) { console.error(`${only} isn't a valid US number`); process.exit(1); }
  numbers = [p];
} else {
  numbers = await everyone();
}

console.log(`\n--- message (${text.length} characters) ---\n${text}\n---\n`);
console.log(`${numbers.length} number(s)${only ? '' : ' on the list'}.`);
if (dryRun) { console.log(numbers.join('\n')); process.exit(0); }
if (!numbers.length) process.exit(0);

const rl = createInterface({ input: process.stdin, output: process.stdout });
const answer = await rl.question(`Type 'broadcast' to send to ${numbers.length} number(s): `);
rl.close();
if (answer.trim().toLowerCase() !== 'broadcast') { console.log('Cancelled.'); process.exit(0); }

const failed = [];
let sent = 0;
for (const phone of numbers) {
  const r = await sendSms(phone, text);
  if (r.ok) { sent++; console.log(`sent ${phone} ${r.sid}`); continue; }
  console.log(`FAILED ${phone}: ${r.code} ${r.message}`);
  failed.push(phone);
  if (r.code === 21610 && supabaseReady())   // they replied STOP: don't try them again
    await db(`subscribers?phone=eq.${encodeURIComponent(phone)}`, { method: 'PATCH', body: { opted_out: true }, prefer: 'return=minimal' });
}
console.log(`\nDone: ${sent} sent, ${failed.length} failed.`);
if (failed.length) console.log('Failed:\n' + failed.join('\n'));
