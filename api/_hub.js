// /api/_hub.js — shared code for Steve's lead hub (not a route: underscore prefix).
//
// The hub is Steve's own dashboard at /hub/. Every inquiry lands in Supabase
// (db/hub.sql) whatever it came from: Facebook and Instagram messages relayed by
// SocialMob (api/socialmob.js), and this website's quote, photo/video and chat
// leads (recordHubLead below). Steve and Mandy never use SocialMob itself.
//
// Alerts: each person chooses, per source, whether they get a phone alert and/or
// an email (hub_alert_prefs; no row = phone on, email off). That's what lets
// Mandy keep, say, Housecall Pro's own alerts and switch ours off for it, so
// nobody gets pinged twice for the same lead.

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import webpush from 'web-push';

const FROM_EMAIL = process.env.FROM_EMAIL || "Steve's HVAC Leads <leads@nexadigitallabs.ai>";
const SESSION_DAYS = 180;
export const COOKIE = 'hub_s';

// ── Sources ─────────────────────────────────────────────────────────────────
// Conversation channel -> the alert switch it belongs to.
export const CHANNEL_SOURCE = {
  facebook: 'facebook',
  instagram: 'instagram',
  quote: 'website',
  photo_video: 'website',
  chat: 'website',
  hcp: 'hcp',
  nextdoor: 'nextdoor',
};
export const CHANNEL_LABEL = {
  facebook: 'Messenger',
  instagram: 'Instagram',
  quote: 'Quote form',
  photo_video: 'Photo/Video',
  chat: 'Website chat',
  hcp: 'Housecall Pro',
  nextdoor: 'Nextdoor',
};
// The switches shown on the Alerts screen. Housecall Pro and Nextdoor are added
// here once they feed the hub.
export const ALERT_SOURCES = [
  { key: 'facebook', label: 'Facebook Messenger' },
  { key: 'instagram', label: 'Instagram messages' },
  { key: 'website', label: 'Website leads (quote, photo/video, chat)' },
  { key: 'google_review', label: 'New Google reviews' },
];

// Website leads keep the customer's name, phone and email in the hub only this
// long (Steve's lead email keeps the full copy). /diagnose promises 7 days.
const CONTACT_DAYS = { photo_video: 7, quote: 30, chat: 30 };

// ── Database ────────────────────────────────────────────────────────────────
let client = null;
export function db() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('Supabase not configured');
  client = client || createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
  return client;
}

export async function getState(key) {
  const { data } = await db().from('hub_state').select('value').eq('key', key).maybeSingle();
  return data?.value ?? null;
}
export async function setState(key, value) {
  await db().from('hub_state').upsert({ key, value: String(value), updated_at: new Date().toISOString() });
}

// Gives up after `ms` so a slow Supabase never holds up a customer.
export function withTimeout(promise, ms, label) {
  let t;
  return Promise.race([
    promise,
    new Promise((resolve) => { t = setTimeout(() => { console.error(`[hub] ${label} timed out`); resolve(null); }, ms); }),
  ]).finally(() => clearTimeout(t));
}

// Where links in emails point. HUB_ORIGIN wins; otherwise this deployment.
// The public site's address, for canonical links and sitemaps. Set SITE_ORIGIN
// to https://stevesairconditioningandheating.com on domain switch day.
export function siteOrigin() {
  return (process.env.SITE_ORIGIN || 'https://steves-heating-and-air.vercel.app').replace(/\/$/, '');
}

export function hubOrigin() {
  if (process.env.HUB_ORIGIN) return process.env.HUB_ORIGIN.replace(/\/$/, '');
  if (process.env.VERCEL_ENV === 'production') return 'https://steves-heating-and-air.vercel.app';
  return process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000';
}

// ── Sessions (signed cookie: "<userId>.<expires>.<signature>") ─────────────
function secret() {
  const s = process.env.HUB_SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('HUB_SESSION_SECRET missing or too short');
  return s;
}
function sign(value) {
  return createHmac('sha256', secret()).update(value).digest('base64url');
}

export function sessionCookie(userId) {
  const exp = Date.now() + SESSION_DAYS * 86400_000;
  const value = `${userId}.${exp}`;
  return `${COOKIE}=${value}.${sign(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`;
}
export const clearCookie = `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

function readCookie(req, name) {
  const raw = req.headers?.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

// The signed-in person, or null.
export async function currentUser(req) {
  const c = readCookie(req, COOKIE);
  if (!c) return null;
  const [id, exp, sig] = c.split('.');
  if (!id || !exp || !sig) return null;
  const want = Buffer.from(sign(`${id}.${exp}`));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  if (Number(exp) < Date.now()) return null;
  const { data } = await db().from('hub_users').select('id, name, email, active').eq('id', Number(id)).maybeSingle();
  return data && data.active ? data : null;
}

export function hashToken(t) {
  return createHash('sha256').update(t).digest('hex');
}
export function newToken() {
  return randomBytes(32).toString('base64url');
}

// ── Email ───────────────────────────────────────────────────────────────────
export async function sendEmail({ to, subject, html }) {
  if (!process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY missing');
  const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: FROM_EMAIL, to, subject, html });
  if (error) throw new Error(error.message || 'Resend error');
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ── Alerts ──────────────────────────────────────────────────────────────────
let vapidReady = false;
function pushReady() {
  if (vapidReady) return true;
  const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv } = process.env;
  if (!pub || !priv) return false;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:leads@nexadigitallabs.ai', pub, priv);
  vapidReady = true;
  return true;
}

async function pushTo(sub, payload) {
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload),
      { TTL: 86400, urgency: 'high' }
    );
    await db().from('hub_push_subs').update({ last_ok_at: new Date().toISOString() }).eq('id', sub.id);
  } catch (err) {
    // 404/410: the phone dropped this subscription (app removed, alerts turned off).
    if (err?.statusCode === 404 || err?.statusCode === 410) {
      await db().from('hub_push_subs').delete().eq('id', sub.id);
    } else {
      console.error('[hub] push failed', err?.statusCode, err?.body || err?.message);
    }
  }
}

/**
 * Tell everyone who wants to hear about `source`.
 * { title, body, path } — path is a hub link like "/hub/?c=12".
 * onlyUserId: send to one person only (the "Send a test alert" button).
 * Never throws.
 */
export async function alert(source, { title, body, path = '/hub/' }, { onlyUserId = null } = {}) {
  try {
    let q = db().from('hub_users').select('id, name, email').eq('active', true);
    if (onlyUserId) q = q.eq('id', onlyUserId);
    const { data: users = [] } = await q;
    if (!users?.length) return;
    const ids = users.map((u) => u.id);
    const [{ data: prefs = [] }, { data: subs = [] }] = await Promise.all([
      db().from('hub_alert_prefs').select('user_id, push, email').eq('source', source).in('user_id', ids),
      db().from('hub_push_subs').select('id, user_id, endpoint, p256dh, auth').in('user_id', ids),
    ]);
    const canPush = pushReady();
    const jobs = [];
    for (const u of users) {
      const p = prefs?.find((x) => x.user_id === u.id) || { push: true, email: false };
      if (p.push && canPush) {
        for (const s of subs?.filter((x) => x.user_id === u.id) || []) {
          jobs.push(pushTo(s, { title, body, url: path, tag: path }));
        }
      }
      if (p.email) {
        const link = hubOrigin() + path;
        jobs.push(
          sendEmail({
            to: u.email,
            subject: title,
            html: `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;color:#111827">
              <p style="margin:0 0 8px"><b>${escapeHtml(title)}</b></p>
              <p style="margin:0 0 18px;color:#374151">${escapeHtml(body)}</p>
              <a href="${escapeHtml(link)}" style="display:inline-block;background:#B91C1C;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:8px">Open in your dashboard</a>
              <p style="margin:22px 0 0;font-size:13px;color:#6B7280">You can turn these emails off on the Alerts screen in your dashboard.</p></div>`,
          }).catch((e) => console.error('[hub] alert email failed', e.message))
        );
      }
    }
    await Promise.all(jobs);
  } catch (err) {
    console.error('[hub] alert failed', err?.message || err);
  }
}

// ── Website leads → hub ─────────────────────────────────────────────────────
/**
 * Called by quote.js, diagnose.js and chat.js after Steve's lead email.
 * Adds the lead to the hub and alerts. Never throws; gives up after 5 s.
 */
export async function recordHubLead({ channel, name, phone, email, place, summary, details }) {
  if (!CONTACT_DAYS[channel]) return;
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return;
  const run = async () => {
    const now = new Date();
    const clip = (v, n) => (v == null || v === '' ? null : String(v).slice(0, n));
    const { data: conv, error } = await db()
      .from('hub_conversations')
      .insert({
        channel,
        customer_name: clip(name, 80),
        phone: clip(phone, 30),
        email: clip(email, 120),
        place: clip(place, 60),
        summary: clip(summary, 200),
        details: details && typeof details === 'object' ? details : null,
        last_message_at: now.toISOString(),
        contact_expires_at: new Date(now.getTime() + CONTACT_DAYS[channel] * 86400_000).toISOString(),
      })
      .select('id')
      .single();
    if (error) throw error;
    if (summary) {
      await db().from('hub_messages').insert({
        conversation_id: conv.id, direction: 'in', text: clip(summary, 2000), sent_at: now.toISOString(),
      });
    }
    const who = [name, place].filter(Boolean).join(' · ') || 'A customer';
    await alert('website', {
      title: `New ${CHANNEL_LABEL[channel].toLowerCase()} lead: ${who}`,
      body: clip(summary, 140) || 'Open the dashboard to call or text them.',
      path: `/hub/?c=${conv.id}`,
    });
  };
  await withTimeout(run().catch((e) => console.error('[hub] recordHubLead failed', e?.message || e)), 5000, 'recordHubLead');
}

// ── SocialMob messages → hub ────────────────────────────────────────────────
/**
 * Store one { conversation, message } item from SocialMob (pushed to
 * api/socialmob.js, or fetched by the hourly catch-up in api/hub-sync.js).
 * Returns { conversationId, isNew, direction }. Alerts on a new incoming message
 * unless quiet (catch-up of anything older than 2 hours stays quiet).
 */
export async function storeSocialMobItem(item, { quiet = false } = {}) {
  const c = item?.conversation;
  const m = item?.message;
  if (!c?.id || !m?.id || !['facebook', 'instagram'].includes(c.platform)) return { isNew: false };

  const sentAt = m.sent_at ? new Date(m.sent_at) : new Date();
  const who = {
    customer_name: c.customer_name ? String(c.customer_name).slice(0, 80) : null,
    customer_handle: c.customer_username ? String(c.customer_username).slice(0, 80) : null,
    can_reply_until: c.can_reply_until || null,
  };
  let { data: conv, error } = await db()
    .from('hub_conversations')
    .select('id, last_message_at')
    .eq('channel', c.platform)
    .eq('external_id', String(c.id))
    .maybeSingle();
  if (error) throw error;
  if (conv) {
    await db().from('hub_conversations').update(who).eq('id', conv.id);
  } else {
    // New conversation: dated by its first message, so the "newest message" check below holds.
    ({ data: conv, error } = await db()
      .from('hub_conversations')
      .upsert(
        { channel: c.platform, external_id: String(c.id), ...who, last_message_at: sentAt.toISOString() },
        { onConflict: 'channel,external_id' }
      )
      .select('id, last_message_at')
      .single());
    if (error) throw error;
  }

  const { data: inserted, error: mErr } = await db()
    .from('hub_messages')
    .upsert(
      {
        conversation_id: conv.id,
        external_id: `sm:${m.id}`,
        direction: m.direction === 'out' ? 'out' : 'in',
        text: m.text ? String(m.text).slice(0, 4000) : null,
        attachments: Array.isArray(m.attachments) && m.attachments.length ? m.attachments : null,
        sent_by: m.sent_by ? String(m.sent_by).slice(0, 80) : null,
        sent_at: sentAt.toISOString(),
      },
      { onConflict: 'external_id', ignoreDuplicates: true }
    )
    .select('id');
  if (mErr) throw mErr;
  const isNew = !!inserted?.length;
  if (!isNew) return { conversationId: conv.id, isNew: false };

  // Newest message decides the card: a customer message reopens it, a reply
  // (from the hub, or from the Instagram / Messenger app) marks it done.
  const newer = !conv.last_message_at || sentAt >= new Date(conv.last_message_at);
  if (newer) {
    const patch = { last_message_at: sentAt.toISOString(), summary: previewOf(m) };
    if (m.direction === 'out') {
      Object.assign(patch, {
        status: 'done',
        done_by: m.sent_by || (c.platform === 'instagram' ? 'Instagram app' : 'Messenger app'),
        done_at: sentAt.toISOString(),
      });
    } else {
      Object.assign(patch, { status: 'new', done_by: null, done_at: null });
    }
    await db().from('hub_conversations').update(patch).eq('id', conv.id);
  }

  if (m.direction !== 'out' && !quiet) {
    const name = c.customer_name || (c.customer_username ? `@${c.customer_username}` : 'A customer');
    await alert(c.platform, {
      title: `${CHANNEL_LABEL[c.platform]}: ${name}`,
      body: previewOf(m),
      path: `/hub/?c=${conv.id}`,
    });
  }
  return { conversationId: conv.id, isNew: true, direction: m.direction };
}

function previewOf(m) {
  const t = String(m?.text || '').replace(/\s+/g, ' ').trim();
  if (t) return t.length > 140 ? `${t.slice(0, 139)}…` : t;
  const a = Array.isArray(m?.attachments) ? m.attachments : [];
  if (!a.length) return 'Message';
  const kind = a[0]?.type;
  const word = kind === 'image' ? 'Photo' : kind === 'video' ? 'Video' : kind === 'audio' ? 'Voice message' : 'Attachment';
  return a.length > 1 ? `${word} and ${a.length - 1} more` : word;
}

// ── SocialMob API (website key) ─────────────────────────────────────────────
export function socialmobBase() {
  return (process.env.SOCIALMOB_URL || 'https://app.socialmob.ai').replace(/\/$/, '');
}
export async function socialmob(path, init = {}) {
  const key = process.env.SOCIALMOB_WEBSITE_KEY;
  if (!key) throw new Error('SOCIALMOB_WEBSITE_KEY missing');
  const res = await fetch(socialmobBase() + path, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, body };
}
