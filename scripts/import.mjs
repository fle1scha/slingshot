/* Fill the Supabase list from numbers you already have. Runs on this Mac, reading settings from .env.
   Numbers already on the list are left alone.

   node --env-file=.env scripts/import.mjs --file contacts.txt    → any text file; every US phone number in it is picked up
   node --env-file=.env scripts/import.mjs --from-twilio          → every number the Twilio account has ever texted
   add --dry-run to count them without writing anything */

import { readFile } from 'node:fs/promises';
import { toE164, supabaseReady, db } from '../api/_lib/services.js';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const fileAt = args.indexOf('--file');
const phones = new Set();

if (fileAt >= 0) {
  const text = await readFile(args[fileAt + 1], 'utf8');
  for (const m of text.matchAll(/\+?\d[\d ().-]{8,16}\d/g)) { const p = toE164(m[0]); if (p) phones.add(p); }
}

if (args.includes('--from-twilio')) {
  const sid = process.env.TWILIO_ACCOUNT_SID, auth = 'Basic ' + Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64');
  let url = `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json?PageSize=1000&From=${encodeURIComponent(process.env.TWILIO_PHONE_NUMBER)}`;
  while (url) {
    const r = await fetch(url, { headers: { Authorization: auth } });
    if (!r.ok) { console.error('Twilio:', r.status, await r.text()); process.exit(1); }
    const page = await r.json();
    for (const m of page.messages) { const p = toE164(m.to); if (p) phones.add(p); }
    url = page.next_page_uri ? `https://api.twilio.com${page.next_page_uri}` : null;
    process.stdout.write(`\r${phones.size} numbers so far`);
  }
  console.log();
}

if (fileAt < 0 && !args.includes('--from-twilio')) { console.error('Give --file <path> and/or --from-twilio'); process.exit(1); }
console.log(`${phones.size} unique US numbers found.`);
if (dryRun || !phones.size) process.exit(0);
if (!supabaseReady()) { console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing from .env'); process.exit(1); }

const rows = [...phones].map(phone => ({ phone, source: 'import' }));
for (let i = 0; i < rows.length; i += 500) {
  const r = await db('subscribers?on_conflict=phone', { method: 'POST', body: rows.slice(i, i + 500), prefer: 'resolution=ignore-duplicates,return=minimal' });
  if (!r.ok) { console.error('Supabase:', r.status, r.data); process.exit(1); }
}
const total = await db('subscribers?select=id&limit=1', { prefer: 'count=exact' });
console.log(`Imported. The list now has ${total.count ?? '?'} numbers.`);
