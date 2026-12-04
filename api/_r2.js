// /api/_r2.js — shared Cloudflare R2 helpers (not a route: Vercel skips
// files in api/ that start with an underscore).
//
// Customer videos for /diagnose live in a private R2 bucket. R2 is plain
// object storage: no webhooks, no processing, no notifications of any kind.
// The bucket has a lifecycle rule that deletes objects 7 days after upload (was 2; must be set to 7 in the Cloudflare dashboard),
// and the hourly cleanup cron also deletes them alongside their DB row.
//
// Access is only ever through short-lived presigned URLs:
//   - PUT  (browser upload)  — expires in 15 minutes
//   - GET  (Steve's email)   — expires in 7 days, matching retention (7 days is the R2 maximum)
//
// aws4fetch does SigV4 signing with fetch + WebCrypto (both built into
// Node 22), so there is no AWS SDK to bundle.

import { AwsClient } from 'aws4fetch';

const ACCOUNT_ID = process.env.R2_ACCOUNT_ID;
const ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID;
const SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY;
const BUCKET = process.env.R2_BUCKET;

// Keys look like 2026-12-03/vid_mf3k2a_x7q9zp.mp4 — anything else is refused,
// so a client can never point the server at an arbitrary object.
export const VIDEO_KEY_RE = /^\d{4}-\d{2}-\d{2}\/vid_[a-z0-9]+_[a-z0-9]+\.(mp4|mov|webm|m4v)$/;

// Stored in diagnose_submissions.video_path so cleanup knows where it lives.
export const R2_PREFIX = 'r2:';

export function r2Configured() {
  return Boolean(ACCOUNT_ID && ACCESS_KEY_ID && SECRET_ACCESS_KEY && BUCKET);
}

let client = null;
function getClient() {
  if (!r2Configured()) throw new Error('R2 env vars missing (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET)');
  if (!client) {
    client = new AwsClient({
      accessKeyId: ACCESS_KEY_ID,
      secretAccessKey: SECRET_ACCESS_KEY,
      service: 's3',
      region: 'auto'
    });
  }
  return client;
}

function objectUrl(key) {
  const path = key.split('/').map(encodeURIComponent).join('/');
  return `https://${ACCOUNT_ID}.r2.cloudflarestorage.com/${encodeURIComponent(BUCKET)}/${path}`;
}

async function presign(method, key, expiresSeconds) {
  const url = new URL(objectUrl(key));
  url.searchParams.set('X-Amz-Expires', String(expiresSeconds));
  const signed = await getClient().sign(new Request(url, { method }), { aws: { signQuery: true } });
  return signed.url;
}

export function presignUpload(key) {
  return presign('PUT', key, 15 * 60);
}

export function presignDownload(key, expiresSeconds = 7 * 24 * 60 * 60) {
  return presign('GET', key, Math.min(expiresSeconds, 7 * 24 * 60 * 60));
}

export async function deleteObject(key) {
  const res = await getClient().fetch(objectUrl(key), { method: 'DELETE' });
  // 204 = deleted, 404 = already gone (e.g. the lifecycle rule beat us to it)
  if (!res.ok && res.status !== 404) throw new Error(`R2 delete failed: HTTP ${res.status}`);
}

export function newVideoKey(ext) {
  const id = `vid_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  return `${new Date().toISOString().slice(0, 10)}/${id}.${ext}`;
}
