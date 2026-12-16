# slingshot

slingshot.wtf: a sign-up page for bike races, trail runs, campouts and other adventures. People leave their name and number, get a welcome text, and you text everyone when there's something on.

Built like padstal: static files, a few small Vercel functions, no build step and no npm dependencies.

## What's where
- `index.html`, `static/`: the page (gif background, Are.na slideshow on top, the "stay in touch" form)
- `api/signup.js`: the form posts here. It adds the number to Supabase and sends the welcome text through Twilio.
- `api/arena.js`: background images from an Are.na channel (`ARENA_CHANNEL`, default `left-coast`)
- `admin.html` + `api/admin.js`: the blast page at slingshot.wtf/admin (password, test to your own phone, then send to everyone)
- `api/_lib/services.js`: the Supabase and Twilio calls, plus US phone-number checks
- `api/_lib/store.js`: where the list lives. Production uses Supabase; previews and `vercel dev` use a pretend list of your own number
- `scripts/blast.mjs`: texts everyone from the terminal (the backup to /admin)
- `scripts/import.mjs`: loads existing numbers into the list
- `supabase/schema.sql`: the tables `subscribers` and `blast_log` (`002_blast_log.sql` adds just `blast_log`)
- `docs/`: work logs (newest first by date in the file name)

## Branches
- `dev`: every push makes a Vercel preview. Previews only ever text your own number and never touch the real list.
- `master`: the live site. Merge `dev` into it to go live.

## Setup (once)
1. **Supabase:** create a project at supabase.com. In the SQL Editor, run `supabase/schema.sql`. Under Project Settings → API, copy the project URL and the `service_role` key.
2. **Local settings:** `cp .env.example .env`, then fill it in. Keep `SEND_SMS=off` locally so testing doesn't send real texts.
3. **Vercel:** run `vercel link` (new project, e.g. `slingshot`). In Vercel → Settings → Environment Variables, add `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (production only), `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `ADMIN_PASSWORD` and `ADMIN_PHONE_NUMBER`. Don't add `SEND_SMS` there.
4. **Connect GitHub:** connect fle1scha/slingshot to the project so a push to `master` deploys. Or deploy by hand with `vercel --prod`.
5. **Domain:** add slingshot.wtf to the Vercel project and point its DNS at Vercel.
6. **Rate limit:** in Vercel → Firewall, add a rule that rate-limits `/api/signup`, e.g. 5 requests a minute per IP. This is the only per-IP limit, because the code doesn't store IP addresses. The code adds its own checks: the hidden bot field and US numbers only (no toll-free).
7. **Twilio:** check the account still has credit, and that the number's A2P 10DLC registration is still active. US carriers block unregistered texts.

## Run locally
`npm run dev`, then open http://localhost:3000. This uses `vercel dev`, which reads `.env`.

## Load the old list
```zsh
npm run import -- --from-twilio --dry-run            # every number the Twilio number has texted
npm run import -- --file contacts-from-execute_blast.txt --dry-run
```
Run each again without `--dry-run` to write the numbers. Numbers already on the list are skipped. `contacts*.txt` files are git-ignored.

## Send a blast
Usually from **slingshot.wtf/admin**: write the text, press "send test to me", check your phone, type `broadcast`, then send to everyone. The terminal works too:
```zsh
npm run blast -- -n 4155550123 "test: ride tonight 17:30"     # just you first
npm run blast -- --dry-run "ride tonight 17:30, meet at ..."   # see who'd get it
npm run blast -- "ride tonight 17:30, meet at ..."             # everyone; asks you to type 'broadcast'
```
"STOP to opt out." is added if the message doesn't already include it. Anyone who has replied STOP is marked `opted_out` and skipped from then on.

## License
MIT
