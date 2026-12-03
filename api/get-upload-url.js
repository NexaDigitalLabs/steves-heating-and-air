// /api/get-upload-url.js — Vercel serverless function
// Issues a one-time presigned PUT URL so the browser can upload the customer's
// video straight to Cloudflare R2, bypassing Vercel's 4.5 MB function-body
// limit. Used only for video; photos still go as base64 in /api/diagnose.
//
// The page calls this the moment a video is picked, so the upload runs in the
// background while the customer fills in their name and number.

import { r2Configured, presignUpload, newVideoKey } from './_r2.js';

const ALLOWED_VIDEO_EXT = ['mp4', 'mov', 'webm', 'm4v'];
const MAX_VIDEO_BYTES = 150 * 1024 * 1024; // keep in step with MAX_VIDEO_MB on the page

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!r2Configured()) {
    console.error('get-upload-url: R2 env vars not set');
    return res.status(500).json({ error: 'Server misconfigured' });
  }

  const { extension, size } = req.body || {};
  const ext = String(extension || '').toLowerCase().replace(/^\./, '');
  if (!ALLOWED_VIDEO_EXT.includes(ext)) {
    return res.status(400).json({ error: 'Unsupported video extension' });
  }
  const bytes = Number(size);
  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > MAX_VIDEO_BYTES) {
    return res.status(400).json({ error: 'Video too large' });
  }

  try {
    const key = newVideoKey(ext);
    const uploadUrl = await presignUpload(key);
    return res.status(200).json({ path: key, uploadUrl });
  } catch (err) {
    console.error('get-upload-url: presign failed:', err);
    return res.status(500).json({ error: 'Could not create upload URL' });
  }
}
