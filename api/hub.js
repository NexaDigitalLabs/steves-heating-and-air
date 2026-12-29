// /api/hub.js — everything the dashboard page (/hub/) asks for, in one function
// (one route keeps us well under Vercel's function count). ?a=<action>.
//
// Signing in: Steve or Mandy types their email; if it's in hub_users they get a
// one-time link (20 minutes). The link opens /hub/login/, which POSTs the token
// back here: a plain GET would let email scanners (Yahoo, Outlook) use it up.
// Then a signed cookie keeps them in for 180 days.

import {
  ALERT_SOURCES, CHANNEL_LABEL, alert, clearCookie, currentUser, db, escapeHtml, hashToken,
  getState, hubOrigin, newToken, sendEmail, sessionCookie, socialmob, storeSocialMobItem,
} from './_hub.js';
import { CITIES, MAIN_CITIES, MORE_CITIES, cityOf, smallPhoto } from './_jobs.js';
import { getReviewsPage } from './_gbp.js';

const PUBLIC_ACTIONS = new Set(['login-request', 'login']);
const ACCOUNT_ID = process.env.GBP_ACCOUNT_ID || '112884074543921232687';

// POSTs must come from our own pages (with SameSite cookies, this stops other
// sites from making a signed-in browser do things).
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

const daysAgo = (n) => new Date(Date.now() - n * 86400_000);
const isoDay = (d) => d.toISOString().slice(0, 10);

// ── Sign in ─────────────────────────────────────────────────────────────────
async function loginRequest(req, res) {
  const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 120);
  // Same answer whether or not the email is known, so the form can't be used to
  // find out who has access.
  const done = () => res.status(200).json({ ok: true });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return done();
  const { data: user } = await db().from('hub_users').select('id, name, email, active').eq('email', email).maybeSingle();
  if (!user || !user.active) return done();

  const { count } = await db().from('hub_login_tokens').select('token_hash', { count: 'exact', head: true })
    .eq('user_id', user.id).gt('created_at', daysAgo(15 / 1440).toISOString());
  if ((count || 0) >= 5) return done();

  const token = newToken();
  await db().from('hub_login_tokens').insert({
    token_hash: hashToken(token), user_id: user.id, expires_at: new Date(Date.now() + 20 * 60_000).toISOString(),
  });
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const origin = host ? `https://${host}` : hubOrigin();
  const link = `${origin}/hub/login/?t=${encodeURIComponent(token)}`;
  try {
    await sendEmail({
      to: user.email,
      subject: "Your sign-in link for Steve's dashboard",
      html: `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#111827">
        <p>Hi ${escapeHtml(user.name)},</p>
        <p>Tap the button to sign in to your leads dashboard. The link works once, for 20 minutes.</p>
        <p><a href="${escapeHtml(link)}" style="display:inline-block;background:#B91C1C;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:8px">Sign in</a></p>
        <p style="font-size:13px;color:#6B7280">Didn't ask for this? Ignore this email and nothing happens.</p></div>`,
    });
  } catch (e) {
    console.error('[hub] sign-in email failed', e.message);
  }
  return done();
}

async function login(req, res) {
  const t = String(req.body?.t || '');
  if (t.length < 20) return res.status(400).json({ error: 'That link is not valid.' });
  const { data: row } = await db().from('hub_login_tokens').select('token_hash, user_id, expires_at, used_at')
    .eq('token_hash', hashToken(t)).maybeSingle();
  if (!row || row.used_at || new Date(row.expires_at) < new Date()) {
    return res.status(400).json({ error: 'That link has expired or was already used. Ask for a new one.' });
  }
  // Single use: only the request that flips used_at wins.
  const { data: claimed } = await db().from('hub_login_tokens').update({ used_at: new Date().toISOString() })
    .eq('token_hash', row.token_hash).is('used_at', null).select('user_id');
  if (!claimed?.length) return res.status(400).json({ error: 'That link was already used. Ask for a new one.' });
  const { data: user } = await db().from('hub_users').select('id, name, active').eq('id', row.user_id).maybeSingle();
  if (!user?.active) return res.status(403).json({ error: 'This account is turned off.' });
  res.setHeader('Set-Cookie', sessionCookie(user.id));
  return res.status(200).json({ ok: true, name: user.name });
}

// ── Leads ───────────────────────────────────────────────────────────────────
const CONV_FIELDS = 'id, channel, customer_name, customer_handle, phone, email, place, summary, status, done_by, done_at, can_reply_until, last_message_at, created_at';

// Six in the evening yesterday, Pacific time ("since last night").
function lastNight() {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(new Date());
  const h = Number(parts.find((p) => p.type === 'hour').value);
  const m = Number(parts.find((p) => p.type === 'minute').value);
  return new Date(Date.now() - ((h + 6) * 60 + m) * 60_000);
}

async function feed(req, res, user) {
  const count = (q) => q.then((r) => r.count || 0);
  const convCount = () => db().from('hub_conversations').select('id', { count: 'exact', head: true });
  const [convs, newThisWeek, lastWeek, waiting, sinceNight, calls, conv30, site30, newReviews, reviewSummary, gaSummary] = await Promise.all([
    db().from('hub_conversations').select(CONV_FIELDS).order('last_message_at', { ascending: false }).limit(150).then((r) => r.data || []),
    count(convCount().gte('created_at', daysAgo(7).toISOString())),
    count(convCount().gte('created_at', daysAgo(14).toISOString()).lt('created_at', daysAgo(7).toISOString())),
    count(convCount().eq('status', 'new')),
    count(convCount().gte('created_at', lastNight().toISOString())),
    db().from('gbp_daily').select('day, value').eq('metric', 'CALL_CLICKS').gte('day', isoDay(daysAgo(40))).then((r) => r.data || []),
    db().from('hub_conversations').select('channel').gte('created_at', daysAgo(30).toISOString()).limit(5000).then((r) => r.data || []),
    count(db().from('leads').select('id', { count: 'exact', head: true }).gte('created_at', daysAgo(30).toISOString())),
    count(db().from('gbp_reviews').select('review_id', { count: 'exact', head: true }).gte('created_at', daysAgo(7).toISOString())),
    getState('gbp_review_summary').catch(() => null),
    getState('ga_summary').catch(() => null),
  ]);
  const queue = await websiteQueue();

  // Google's numbers lag a few days: "last 7 days" = the 7 newest days it has.
  const days = [...new Set(calls.map((c) => c.day))].sort().reverse();
  const last7 = new Set(days.slice(0, 7));
  const sumCalls = (pred) => calls.filter(pred).reduce((n, c) => n + (c.value || 0), 0);
  const byChannel = (ch) => conv30.filter((c) => c.channel === ch).length;
  let reviews = null;
  try { reviews = reviewSummary ? JSON.parse(reviewSummary) : null; } catch { reviews = null; }
  let ga = null;
  try { ga = gaSummary ? JSON.parse(gaSummary) : null; } catch { ga = null; }

  return res.status(200).json({
    me: { name: user.name },
    stats: {
      newThisWeek, lastWeek, waiting, sinceNight,
      googleCalls7: days.length ? sumCalls((c) => last7.has(c.day)) : null,
      reviews: reviews ? { ...reviews, newThisWeek: newReviews } : null,
      websiteVisitors: ga ? { n: ga.visitors7, prev: ga.visitorsPrev7, topPage: ga.topPage } : null, // null until GA is set up
      websiteQueue: queue,   // null until the hub_web_jobs table exists
      sources30: [
        { name: 'Google calls', n: days.length ? sumCalls((c) => c.day >= isoDay(daysAgo(30))) : null },
        { name: 'Website', n: site30 },
        { name: 'Instagram', n: byChannel('instagram') },
        { name: 'Messenger', n: byChannel('facebook') },
      ],
    },
    labels: CHANNEL_LABEL,
    conversations: convs,
  });
}

async function thread(req, res) {
  const id = Number(req.query.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'id required' });
  const [{ data: conv }, { data: messages = [] }] = await Promise.all([
    db().from('hub_conversations').select(CONV_FIELDS + ', details').eq('id', id).maybeSingle(),
    db().from('hub_messages').select('id, direction, text, attachments, sent_by, sent_at').eq('conversation_id', id).order('sent_at').limit(300),
  ]);
  if (!conv) return res.status(404).json({ error: 'Not found' });
  return res.status(200).json({ conversation: conv, messages: messages || [] });
}

async function reply(req, res, user) {
  const id = Number(req.body?.id);
  const text = String(req.body?.text || '').trim().slice(0, 1000);
  if (!Number.isInteger(id) || !text) return res.status(400).json({ error: 'Type a message first.' });
  const { data: conv } = await db().from('hub_conversations').select('id, channel, external_id').eq('id', id).maybeSingle();
  if (!conv || !['facebook', 'instagram'].includes(conv.channel) || !conv.external_id) {
    return res.status(400).json({ error: 'This lead can’t be answered from here. Call or text instead.' });
  }
  const r = await socialmob('/api/inbox/feed/reply', {
    method: 'POST',
    body: JSON.stringify({ conversation_id: Number(conv.external_id), text, sent_by: user.name }),
  }).catch((e) => ({ ok: false, status: 502, body: { error: e.message } }));
  if (!r.ok) {
    const closed = r.body?.window || /window|24|7 days/i.test(r.body?.error || '');
    return res.status(r.status === 401 ? 502 : r.status || 502).json({
      error: closed
        ? `Facebook only allows replies for a while after the customer’s last message. Answer them in the ${CHANNEL_LABEL[conv.channel]} app instead.`
        : `Couldn’t send: ${r.body?.error || 'SocialMob didn’t answer'}. Try again in a minute.`,
    });
  }
  if (r.body?.conversation && r.body?.message) await storeSocialMobItem(r.body, { quiet: true });
  await db().from('hub_conversations').update({ status: 'done', done_by: user.name, done_at: new Date().toISOString() }).eq('id', id);
  return res.status(200).json({ ok: true });
}

async function mark(req, res, user) {
  const id = Number(req.body?.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'id required' });
  const done = !!req.body?.done;
  await db().from('hub_conversations').update(
    done ? { status: 'done', done_by: user.name, done_at: new Date().toISOString() } : { status: 'new', done_by: null, done_at: null }
  ).eq('id', id);
  return res.status(200).json({ ok: true });
}

// ── Alerts ──────────────────────────────────────────────────────────────────
async function prefs(req, res, user) {
  if (req.method === 'POST') {
    const source = String(req.body?.source || '');
    if (!ALERT_SOURCES.some((s) => s.key === source)) return res.status(400).json({ error: 'Unknown source' });
    await db().from('hub_alert_prefs').upsert(
      { user_id: user.id, source, push: !!req.body?.push, email: !!req.body?.email },
      { onConflict: 'user_id,source' }
    );
  }
  const [{ data: rows = [] }, { count: phones }] = await Promise.all([
    db().from('hub_alert_prefs').select('source, push, email').eq('user_id', user.id),
    db().from('hub_push_subs').select('id', { count: 'exact', head: true }).eq('user_id', user.id),
  ]);
  return res.status(200).json({
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY || null,
    phones: phones || 0,
    email: user.email,
    sources: ALERT_SOURCES.map((s) => {
      const r = rows?.find((x) => x.source === s.key);
      return { ...s, push: r ? r.push : true, email: r ? r.email : false };
    }),
  });
}

async function pushSub(req, res, user) {
  const s = req.body?.subscription;
  const endpoint = String(s?.endpoint || '');
  if (!/^https:\/\//.test(endpoint) || !s?.keys?.p256dh || !s?.keys?.auth) return res.status(400).json({ error: 'Bad subscription' });
  await db().from('hub_push_subs').upsert(
    { user_id: user.id, endpoint: endpoint.slice(0, 1000), p256dh: String(s.keys.p256dh).slice(0, 200), auth: String(s.keys.auth).slice(0, 100) },
    { onConflict: 'endpoint' }
  );
  return res.status(200).json({ ok: true });
}

async function pushUnsub(req, res, user) {
  const endpoint = String(req.body?.endpoint || '');
  await db().from('hub_push_subs').delete().eq('endpoint', endpoint).eq('user_id', user.id);
  return res.status(200).json({ ok: true });
}

async function testAlert(req, res, user) {
  await alert('website', {
    title: 'Test alert from your dashboard',
    body: `Hi ${user.name}, alerts are working on this phone.`,
    path: '/hub/?tab=alerts',
  }, { onlyUserId: user.id });
  return res.status(200).json({ ok: true });
}

// ── Website / Google numbers ────────────────────────────────────────────────
async function website(req, res) {
  const since56 = isoDay(daysAgo(56));
  const cut28 = isoDay(daysAgo(28));
  const [{ data: daily = [] }, { data: kwRows = [] }, { data: leads = [] }, live] = await Promise.all([
    db().from('gbp_daily').select('day, metric, value').gte('day', since56).limit(5000),
    db().from('gbp_keywords').select('month, term, count, under').order('month', { ascending: false }).limit(200),
    db().from('leads').select('created_at, source, page, service').gte('created_at', daysAgo(30).toISOString()).limit(2000),
    getReviewsPage(ACCOUNT_ID, '', 1).catch(() => null),
  ]);

  const sum = (metrics, from, to) =>
    (daily || []).filter((r) => metrics.includes(r.metric) && r.day >= from && r.day < to).reduce((n, r) => n + r.value, 0);
  const today = isoDay(new Date());
  const pair = (metrics) => ({ now: sum(metrics, cut28, today), before: sum(metrics, since56, cut28) });
  const lastDay = (daily || []).reduce((m, r) => (r.day > m ? r.day : m), '');

  const latestMonth = kwRows?.[0]?.month || null;
  const keywords = (kwRows || []).filter((k) => k.month === latestMonth)
    // Exact counts first; Google's "under N" (count null) rank just below an exact N.
    .sort((a, b) => (b.count ?? (b.under ?? 0) - 0.5) - (a.count ?? (a.under ?? 0) - 0.5)).slice(0, 10);

  const tally = (key) => {
    const m = new Map();
    for (const l of leads || []) { const k = l[key] || 'Unknown'; m.set(k, (m.get(k) || 0) + 1); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, n]) => ({ name, n }));
  };

  return res.status(200).json({
    google: {
      calls: pair(['CALL_CLICKS']),
      websiteClicks: pair(['WEBSITE_CLICKS']),
      directions: pair(['BUSINESS_DIRECTION_REQUESTS']),
      views: pair(['BUSINESS_IMPRESSIONS_MOBILE_SEARCH', 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH', 'BUSINESS_IMPRESSIONS_MOBILE_MAPS', 'BUSINESS_IMPRESSIONS_DESKTOP_MAPS']),
      throughDay: lastDay || null,
      hasData: (daily || []).length > 0,
    },
    reviews: live ? { count: Number(live.totalReviewCount) || null, rating: Number(live.averageRating) || null } : null,
    keywords: { month: latestMonth, list: keywords },
    siteLeads: { total: (leads || []).length, bySource: tally('source'), byPage: tally('page') },
  });
}

// ── Router ──────────────────────────────────────────────────────────────────
const ROUTES = {
  'login-request': { POST: loginRequest },
  login: { POST: login },
  logout: { POST: (req, res) => { res.setHeader('Set-Cookie', clearCookie); return res.status(200).json({ ok: true }); } },
  me: { GET: (req, res, user) => res.status(200).json({ name: user.name }) },
  feed: { GET: feed },
  thread: { GET: thread },
  reply: { POST: reply },
  mark: { POST: mark },
  prefs: { GET: prefs, POST: prefs },
  'push-sub': { POST: pushSub },
  'push-unsub': { POST: pushUnsub },
  'test-alert': { POST: testAlert },
  website: { GET: website },
  jobs: { GET: jobs },
  'job-decide': { POST: jobDecide },
};

// ── Our Work page queue (Website tab) ──────────────────────────────────────
const JOB_FIELDS = 'id, slug, service, city, title, social_caption, write_up, photos, video_url, cover_index, taken_at, status, decided_by, decided_at, published_at, created_at';
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70).replace(/-$/, '') || 'job';
const tableMissing = (error) => error && /does not exist|schema cache/i.test(error.message || '');

// For the Overview box: how many are waiting, plus a few covers.
async function websiteQueue() {
  const { data, count, error } = await db().from('hub_web_jobs')
    .select('id, service, city, photos, cover_index', { count: 'exact' })
    .eq('status', 'waiting').order('taken_at', { ascending: false, nullsFirst: false }).limit(3);
  if (error) return null;
  return {
    count: count || 0,
    items: (data || []).map((j) => ({
      id: j.id,
      label: [j.service, j.city].filter(Boolean).join(', '),
      photo: Array.isArray(j.photos) ? smallPhoto(j.photos[j.cover_index] || j.photos[0] || null) : null,
    })),
  };
}

async function jobs(req, res) {
  const { data, error } = await db().from('hub_web_jobs').select(JOB_FIELDS)
    .order('taken_at', { ascending: false, nullsFirst: false }).limit(500);
  if (tableMissing(error)) return res.status(200).json({ connected: false, jobs: [] });
  if (error) throw error;
  const list = (data || []).map((j) => ({ ...j, thumbs: Array.isArray(j.photos) ? j.photos.map(smallPhoto) : [] }));
  return res.status(200).json({ connected: true, jobs: list, cities: { main: MAIN_CITIES, more: MORE_CITIES } });
}

async function jobDecide(req, res, user) {
  const id = Number(req.body?.id);
  const status = String(req.body?.status || '');
  if (!id || !['waiting', 'approved', 'skipped'].includes(status)) return res.status(400).json({ error: 'Bad request' });
  const patch = { status, updated_at: new Date().toISOString() };
  if (status === 'waiting') Object.assign(patch, { decided_by: null, decided_at: null });
  else Object.assign(patch, { decided_by: user.name, decided_at: patch.updated_at });
  // Edits made before approving are saved with it.
  if (typeof req.body.title === 'string') patch.title = req.body.title.trim().slice(0, 120);
  if (typeof req.body.write_up === 'string') patch.write_up = req.body.write_up.trim().slice(0, 3000);
  if (typeof req.body.city === 'string') {
    patch.city = cityOf(req.body.city);
    if (req.body.city.trim() && !patch.city) return res.status(400).json({ error: `Pick one of: ${CITIES.join(', ')}.` });
  }
  if (Number.isInteger(req.body.cover_index) && req.body.cover_index >= 0 && req.body.cover_index < 50) patch.cover_index = req.body.cover_index;
  if (status === 'approved' && !String(patch.title ?? 'x').trim()) return res.status(400).json({ error: 'Give it a page title first.' });
  if (status === 'approved' && 'city' in patch && !patch.city) return res.status(400).json({ error: 'Pick the city first.' });
  if (status === 'approved') {
    // Its web address is fixed the first time it's approved, so links never break.
    const { data: cur } = await db().from('hub_web_jobs').select('slug, title, published_at').eq('id', id).maybeSingle();
    if (cur && !cur.slug) patch.slug = `${slugify(patch.title ?? cur.title)}-${id}`;
    if (cur && !cur.published_at) patch.published_at = patch.updated_at;
  }
  const { data, error } = await db().from('hub_web_jobs').update(patch).eq('id', id).select(JOB_FIELDS).maybeSingle();
  if (error) throw error;
  if (!data) return res.status(404).json({ error: 'That job is gone.' });
  return res.status(200).json({ job: data });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  const action = String(req.query.a || '');
  const fn = ROUTES[action]?.[req.method];
  if (!fn) return res.status(404).json({ error: 'Unknown action' });
  if (req.method === 'POST' && !sameOrigin(req)) return res.status(403).json({ error: 'Forbidden' });
  try {
    if (PUBLIC_ACTIONS.has(action)) return await fn(req, res);
    const user = await currentUser(req);
    if (!user) return res.status(401).json({ error: 'Signed out' });
    return await fn(req, res, user);
  } catch (err) {
    console.error(`[hub] ${action} failed`, err?.message || err);
    return res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
}
