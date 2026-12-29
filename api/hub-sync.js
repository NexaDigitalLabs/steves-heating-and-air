// /api/hub-sync.js — hourly upkeep for Steve's lead hub (Vercel cron, vercel.json).
//
//  1. SocialMob catch-up: Facebook / Instagram messages the live relay
//     (api/socialmob.js) missed. Anything older than 2 hours is stored quietly.
//  1b. SocialMob jobs for the Our Work queue that the push missed (api/_jobs.js).
//  2. New Google reviews → saved, and an alert ("google_review" switch). The very
//     first run only saves, so nobody gets 600 alerts.
//  3. Once a day: Google Business Profile daily numbers (calls, website clicks,
//     directions, views) and last months' search terms.
//  4. Google Analytics: website visitors, last 7 days, and the top page.
//  5. Clears customer name / phone / email from website leads past their date
//     (7 days for photo/video, as /diagnose promises; 30 for quote and chat).
//
// Auth: Vercel cron's "Authorization: Bearer ${CRON_SECRET}", or a signed-in
// hub user (handy for testing on a preview, where cron doesn't run).

import { alert, currentUser, db, getState, setState, socialmob, storeSocialMobItem } from './_hub.js';
import { getDailySeries, getReviewsPage, getSearchKeywords } from './_gbp.js';
import { gaReady, getWebsiteSummary } from './_ga.js';
import { storeJob } from './_jobs.js';

const ACCOUNT_ID = process.env.GBP_ACCOUNT_ID || '112884074543921232687';
const STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

function pacificDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(d); // YYYY-MM-DD
}

async function socialmobCatchUp() {
  if (!process.env.SOCIALMOB_WEBSITE_KEY) return 'skipped: no SocialMob key yet';
  let since = (await getState('socialmob_since')) || new Date(Date.now() - 7 * 86400_000).toISOString();
  let stored = 0;
  for (let page = 0; page < 10; page++) {
    const r = await socialmob(`/api/inbox/feed?since=${encodeURIComponent(since)}`);
    if (!r.ok) throw new Error(`feed ${r.status}: ${r.body?.error || ''}`);
    const items = r.body.items || [];
    for (const item of items) {
      const sent = new Date(item?.message?.sent_at || 0).getTime();
      const res = await storeSocialMobItem(item, { quiet: Date.now() - sent > 2 * 3600_000 });
      if (res.isNew) stored++;
    }
    if (r.body.next_since) since = r.body.next_since;
    await setState('socialmob_since', since);
    if (items.length < 500) break;
  }
  return `${stored} new`;
}

async function socialmobJobs() {
  if (!process.env.SOCIALMOB_WEBSITE_KEY) return 'skipped: no SocialMob key yet';
  let since = (await getState('socialmob_jobs_since')) || new Date(Date.now() - 30 * 86400_000).toISOString();
  const tally = {};
  for (let page = 0; page < 5; page++) {
    const r = await socialmob(`/api/website/jobs?since=${encodeURIComponent(since)}`);
    if (r.status === 404 && !r.body?.items) return 'not offered by SocialMob yet';
    if (!r.ok) throw new Error(`jobs feed ${r.status}: ${r.body?.error || ''}`);
    const items = r.body.items || [];
    // One at a time; a job that fails stops here so the next run tries it again.
    for (const item of items) {
      const { result } = await storeJob({ type: 'job', ...item });
      tally[result] = (tally[result] || 0) + 1;
    }
    const next = r.body.next_since || r.body.nextSince;
    if (next) since = next;
    await setState('socialmob_jobs_since', since);
    if (items.length < 100) break;
  }
  return Object.entries(tally).map(([k, n]) => `${n} ${k}`).join(', ') || 'none';
}

async function reviews() {
  const page = await getReviewsPage(ACCOUNT_ID, '', 50);
  await setState('gbp_review_summary', JSON.stringify({
    count: Number(page.totalReviewCount) || null, rating: Number(page.averageRating) || null,
  }));
  const list = page.reviews || [];
  if (!list.length) return 'none';
  const { count: known } = await db().from('gbp_reviews').select('review_id', { count: 'exact', head: true });
  const ids = list.map((r) => r.reviewId);
  const { data: have = [] } = await db().from('gbp_reviews').select('review_id').in('review_id', ids);
  const haveSet = new Set((have || []).map((x) => x.review_id));
  const fresh = list.filter((r) => !haveSet.has(r.reviewId));
  if (!fresh.length) return '0 new';
  await db().from('gbp_reviews').upsert(
    fresh.map((r) => ({
      review_id: r.reviewId,
      stars: STARS[r.starRating] || null,
      reviewer: r.reviewer?.displayName?.slice(0, 80) || null,
      comment: r.comment ? r.comment.slice(0, 4000) : null,
      created_at: r.createTime || null,
    })),
    { onConflict: 'review_id', ignoreDuplicates: true }
  );
  if (known) {
    for (const r of fresh.slice(0, 5)) {
      const stars = STARS[r.starRating] || 0;
      const first = (r.reviewer?.displayName || 'Someone').split(/\s+/)[0];
      await alert('google_review', {
        title: `New ${stars}-star Google review from ${first}`,
        body: (r.comment || '').replace(/\s+/g, ' ').slice(0, 140) || 'No text, just stars.',
        path: '/hub/?tab=website',
      });
    }
  }
  return `${fresh.length} new${known ? '' : ' (first run: saved without alerts)'}`;
}

async function dailyGoogle() {
  const today = pacificDate();
  if ((await getState('gbp_daily_on')) === today) return 'already done today';
  const rows = await getDailySeries(40);
  if (rows.length) await db().from('gbp_daily').upsert(rows, { onConflict: 'day,metric' });

  // Search terms: the last two full months (Google publishes a month after it ends).
  const now = new Date();
  for (const back of [1, 2]) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    const month = d.toISOString().slice(0, 10);
    try {
      const terms = await getSearchKeywords(d.getUTCFullYear(), d.getUTCMonth() + 1);
      const kw = terms.slice(0, 100).map((t) => ({
        month,
        term: String(t.term).slice(0, 120),
        count: typeof t.count === 'number' ? t.count : null,
        under: typeof t.count === 'number' ? null : Number(String(t.count).replace(/\D/g, '')) || null,
      }));
      if (kw.length) await db().from('gbp_keywords').upsert(kw, { onConflict: 'month,term' });
    } catch (e) {
      console.error('[hub-sync] keywords', month, e.message);
    }
  }
  await setState('gbp_daily_on', today);
  return `${rows.length} values`;
}

async function analytics() {
  if (!gaReady()) return 'not set up';
  const sum = await getWebsiteSummary();
  await setState('ga_summary', JSON.stringify(sum));
  return `${sum.visitors7} visitors`;
}

async function cleanup() {
  const now = new Date().toISOString();
  const { data: wiped = [] } = await db()
    .from('hub_conversations')
    .update({ customer_name: null, phone: null, email: null, details: null, contact_expires_at: null })
    .lt('contact_expires_at', now)
    .select('id');
  // Photo/video descriptions are part of what /diagnose promises to delete.
  const ids = (wiped || []).map((x) => x.id);
  if (ids.length) {
    await db().from('hub_messages').delete().in('conversation_id', ids);
    await db().from('hub_conversations').update({ summary: 'Details cleared after the retention period' }).in('id', ids).eq('channel', 'photo_video');
  }
  await db().from('hub_login_tokens').delete().lt('expires_at', new Date(Date.now() - 86400_000).toISOString());
  return `${ids.length} cleared`;
}

export default async function handler(req, res) {
  const auth = req.headers.authorization || '';
  const cronOk = process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`;
  if (!cronOk && !(await currentUser(req).catch(() => null))) return res.status(401).json({ error: 'Unauthorized' });

  const out = {};
  for (const [name, fn] of Object.entries({ socialmob: socialmobCatchUp, jobs: socialmobJobs, reviews, google: dailyGoogle, analytics, cleanup })) {
    try {
      out[name] = await fn();
    } catch (err) {
      out[name] = `failed: ${err?.message || err}`;
      console.error(`[hub-sync] ${name}`, err);
    }
  }
  return res.status(200).json(out);
}
