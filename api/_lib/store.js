/* Where the phone list and the blast history live, behind one small interface.

   Only production uses the real list:
     VERCEL_ENV=production (the live site)          → Supabase (tables subscribers and blast_log)
     LIST_STORE=supabase (set by hand, on this Mac) → Supabase, for testing against the real list with SEND_SMS=off
     anything else (Vercel previews, `vercel dev`)  → a pretend list held in memory: only DEV_LIST numbers
                                                      (comma-separated; default ADMIN_PHONE_NUMBER). Nothing is saved,
                                                      and Supabase is never contacted, whatever settings exist.
   The memory store resets whenever Vercel starts a fresh copy of the function: fine for testing. */

import { toE164, supabaseReady, db } from './services.js';

// ---------- Supabase ----------

const supabaseStore = {
  kind: 'supabase',

  /** → 'added' | 'exists' | 'error' */
  async addSubscriber(name, phone) {
    const r = await db('subscribers', { method: 'POST', prefer: 'return=minimal', body: { name, phone } });
    if (r.status === 409) return 'exists';
    if (!r.ok) { console.error('supabase insert failed', r.status, r.data); return 'error'; }
    return 'added';
  },

  async activeCount() {
    const r = await db('subscribers?select=id&opted_out=eq.false&limit=1', { prefer: 'count=exact' });
    return r.ok ? r.count : null;
  },

  async activePhones() {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const r = await db(`subscribers?select=phone&opted_out=eq.false&order=id&offset=${from}&limit=1000`);
      if (!r.ok) throw new Error(`supabase ${r.status}`);
      out.push(...r.data.map(x => x.phone));
      if (r.data.length < 1000) return out;
    }
  },

  async markOptedOut(phone) {
    await db(`subscribers?phone=eq.${encodeURIComponent(phone)}`, { method: 'PATCH', body: { opted_out: true }, prefer: 'return=minimal' });
  },

  /** null = the blast_log table is missing */
  async recentBlasts() {
    const r = await db('blast_log?select=id,body,status,recipients,sent,failed,created_at&order=id.desc&limit=5');
    return r.ok ? r.data : null;
  },

  /** → true / false, or null if the blast_log table is missing */
  async sentRecently(body, hours) {
    const since = new Date(Date.now() - hours * 3600_000).toISOString();
    const r = await db(`blast_log?select=id&body=eq.${encodeURIComponent(body)}&created_at=gte.${since}&limit=1`);
    return r.ok ? r.data.length > 0 : null;
  },

  async startBlast(body, recipients) {
    const r = await db('blast_log', { method: 'POST', prefer: 'return=representation', body: { body, recipients } });
    return r.ok ? r.data[0].id : null;
  },

  async finishBlast(id, { sent, failures }) {
    await db(`blast_log?id=eq.${id}`, {
      method: 'PATCH', prefer: 'return=minimal',
      body: { status: 'done', sent, failed: failures.length, failures, finished_at: new Date().toISOString() }
    });
  }
};

// ---------- memory (previews and testing) ----------

function memoryStore() {
  const seed = (process.env.DEV_LIST || process.env.ADMIN_PHONE_NUMBER || '').split(',').map(toE164).filter(Boolean);
  const subs = new Map(seed.map(phone => [phone, { name: 'dev', opted_out: false }]));
  const blasts = [];
  return {
    kind: 'memory',
    async addSubscriber(name, phone) {
      if (subs.has(phone)) return 'exists';
      subs.set(phone, { name, opted_out: false });
      return 'added';
    },
    async activeCount() { return [...subs.values()].filter(s => !s.opted_out).length; },
    async activePhones() { return [...subs].filter(([, s]) => !s.opted_out).map(([p]) => p); },
    async markOptedOut(phone) { if (subs.has(phone)) subs.get(phone).opted_out = true; },
    async recentBlasts() { return blasts.slice(-5).reverse(); },
    async sentRecently(body, hours) { return blasts.some(b => b.body === body && Date.now() - Date.parse(b.created_at) < hours * 3600_000); },
    async startBlast(body, recipients) {
      const b = { id: blasts.length + 1, body, recipients, status: 'sending', sent: 0, failed: 0, created_at: new Date().toISOString() };
      blasts.push(b);
      return b.id;
    },
    async finishBlast(id, { sent, failures }) { Object.assign(blasts[id - 1], { status: 'done', sent, failed: failures.length }); }
  };
}

let memory;
export const usesRealList = () => process.env.VERCEL_ENV === 'production' || process.env.LIST_STORE === 'supabase';
export function getStore() {
  if (!usesRealList()) return (memory ||= memoryStore());
  return supabaseReady() ? supabaseStore : null;
}
