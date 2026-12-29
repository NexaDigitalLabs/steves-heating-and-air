// /api/_jobs.js — jobs that SocialMob sends for the Our Work page.
//
// SocialMob pushes { type: "job", action, job } to api/socialmob.js when Steve
// approves a job photo there, and the hourly catch-up in api/hub-sync.js fetches
// any it missed. The job lands in hub_web_jobs as "waiting" for the hub's
// Website tab; nothing goes on the site until someone approves it there.
// Spec: Github Clones/socialmob-website-jobs-handoff.md.
//
// Photos: SocialMob deletes its full-size copies once a post is live, so every
// photo is copied into our own storage (bucket "our-work", public) at two sizes,
// upright and with all metadata (incl. GPS) stripped:
//   <hash>-1600.webp  the job page            (~150–350 KB)
//   <hash>-640.webp   cards and thumbnails    (~40–80 KB)
// hub_web_jobs.photos keeps the 1600 links; smallPhoto() gives the 640 one.

import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { db } from './_hub.js';

export const BUCKET = 'our-work';
const BIG = 1600;
const SMALL = 640;
const MAX_PHOTOS = 10;
const MAX_BYTES = 25 * 1024 * 1024;

// Steve's 10 main cities come first (the one-tap buttons); the rest have city pages too.
export const MAIN_CITIES = ['Murrieta', 'Temecula', 'Wildomar', 'Lake Elsinore', 'Menifee', 'Canyon Lake', 'Sun City', 'Winchester', 'French Valley', 'Perris'];
export const MORE_CITIES = ['Aguanga', 'Anza', 'Corona', 'Fallbrook', 'Hemet', 'Homeland', 'Moreno Valley', 'Rainbow', 'Riverside', 'Romoland', 'San Bernardino'];
export const CITIES = [...MAIN_CITIES, ...MORE_CITIES];

// Service ids from public/data/knowledge-base.json → the name shown on the site.
export const SERVICES = {
  ac: 'Air Conditioning', furnace: 'Furnaces', heatpump: 'Heat Pumps', maintenance: 'HVAC Maintenance',
  'air-quality': 'Air Quality Control', ductless: 'Ductless Mini-Splits', 'whole-house-fans': 'Whole House Fans',
  ductwork: 'Ductwork & Airflow', 'condenser-relo': 'Condenser Relocation', 'com-hvac': 'Commercial HVAC',
  drain: 'Drain Cleaning', 'oven-hoods': 'Oven Hood Installation',
};

const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** One of our cities (any case or spacing), or null. */
export function cityOf(v) {
  const k = squash(v);
  return (k && CITIES.find((c) => squash(c) === k)) || null;
}

/** A service id or a service name → the site's service name, or null. */
export function serviceOf(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  if (SERVICES[s.toLowerCase()]) return SERVICES[s.toLowerCase()];
  const k = squash(s);
  return Object.values(SERVICES).find((n) => squash(n) === k) || null;
}

/** The card-size copy of one of our photos; any other link comes back as is. */
export function smallPhoto(url) {
  return typeof url === 'string' ? url.replace(new RegExp(`-${BIG}\\.webp$`), `-${SMALL}.webp`) : url;
}

const text = (v, n) => (v == null ? null : String(v).replace(/\r\n?/g, '\n').trim().slice(0, n) || null);
const httpsUrl = (u) => { try { const x = new URL(String(u)); return x.protocol === 'https:' ? x.href : null; } catch { return null; } };
const isoOrNull = (v) => { const d = new Date(v); return v && !Number.isNaN(d.getTime()) ? d.toISOString() : null; };

let bucketReady = false;
async function upload(path, bytes) {
  const put = () => db().storage.from(BUCKET).upload(path, bytes, { contentType: 'image/webp', upsert: true, cacheControl: '31536000' });
  let { error } = await put();
  if (error && !bucketReady && /not found|does not exist/i.test(error.message || '')) {
    const made = await db().storage.createBucket(BUCKET, { public: true });
    if (made.error && !/already exists/i.test(made.error.message || '')) throw made.error;
    ({ error } = await put());
  }
  if (error) throw error;
  bucketReady = true;
  return db().storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

/** Download one photo, shrink it to both sizes, store them; returns the page-size link. */
export async function copyPhoto(url, folder) {
  const src = httpsUrl(url);
  if (!src) throw new Error('photo link is not https');
  const r = await fetch(src, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`photo download ${r.status}`);
  if (Number(r.headers.get('content-length')) > MAX_BYTES) throw new Error('photo too large');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error('photo too large');
  const hash = createHash('sha256').update(buf).digest('hex').slice(0, 16);
  // rotate() turns it upright from EXIF; sharp drops all metadata unless asked to keep it.
  const shrink = (edge, quality) => sharp(buf, { failOn: 'none', limitInputPixels: 80_000_000 })
    .rotate().resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
    .webp({ quality }).toBuffer();
  const [big, small] = await Promise.all([shrink(BIG, 80), shrink(SMALL, 76)]);
  const base = `jobs/${folder}/${hash}`;
  const [bigUrl] = await Promise.all([upload(`${base}-${BIG}.webp`, big), upload(`${base}-${SMALL}.webp`, small)]);
  return bigUrl;
}

async function copyAll(urls, folder) {
  const out = new Array(urls.length);
  let next = 0;
  async function worker() {
    while (next < urls.length) {
      const i = next++;
      out[i] = await copyPhoto(urls[i], folder);
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  return out;
}

/**
 * Store one { type: "job", action, job } from SocialMob.
 * Returns { result: "added" | "updated" | "kept" | "removed" | "ignored" }.
 * Throws when it couldn't store it (bad photo download, database down), so the
 * sender, or the next catch-up, tries again.
 */
export async function storeJob(body) {
  const j = body?.job;
  const externalId = text(j?.id, 120);
  if (!externalId) return { result: 'ignored', error: 'job.id missing' };
  const action = body.action === 'remove' ? 'remove' : 'upsert';

  const { data: cur, error: curErr } = await db().from('hub_web_jobs')
    .select('id, status, cover_index').eq('external_id', externalId).maybeSingle();
  if (curErr) throw curErr;
  const now = new Date().toISOString();

  if (action === 'remove') {
    if (!cur || cur.status === 'skipped') return { result: 'ignored' };
    const { error } = await db().from('hub_web_jobs')
      .update({ status: 'skipped', decided_by: 'SocialMob (removed there)', decided_at: now, updated_at: now })
      .eq('id', cur.id);
    if (error) throw error;
    return { result: 'removed' };
  }

  // Once Steve or Mandy has approved or skipped it here, their version wins.
  if (cur && cur.status !== 'waiting') return { result: 'kept' };

  const urls = (Array.isArray(j.photos) ? j.photos : [])
    .map((p) => httpsUrl(typeof p === 'string' ? p : p?.url)).filter(Boolean).slice(0, MAX_PHOTOS);
  const folder = externalId.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 60) || 'job';
  const photos = await copyAll(urls, folder);

  const row = {
    external_id: externalId,
    service: serviceOf(j.service),
    city: cityOf(j.city),
    title: text(j.title, 120) || '',
    write_up: text(j.write_up, 3000),
    social_caption: text(j.social_caption, 3000),
    photos,
    video_url: null, // videos come later (SocialMob's are on Cloudflare Stream and get deleted)
    taken_at: isoOrNull(j.taken_at) || isoOrNull(j.approved_at) || now,
    updated_at: now,
  };
  if (cur) {
    row.cover_index = cur.cover_index < photos.length ? cur.cover_index : 0;
    const { error } = await db().from('hub_web_jobs').update(row).eq('id', cur.id).eq('status', 'waiting');
    if (error) throw error;
    return { result: 'updated' };
  }
  const { error } = await db().from('hub_web_jobs').upsert({ ...row, status: 'waiting', cover_index: 0 }, { onConflict: 'external_id', ignoreDuplicates: true });
  if (error) throw error;
  return { result: 'added' };
}
