// /api/cleanup-old-submissions.js — Vercel cron endpoint
// Runs hourly (configured in vercel.json). Deletes diagnose_submissions rows
// older than 7 days along with their associated storage objects, then sweeps
// any leftover files in day-folders older than the cutoff (orphaned uploads).
//
// Auth: Vercel cron sends a known secret in the authorization header. Set
// CRON_SECRET in Vercel env vars to a random string — only requests with
// that bearer token will be accepted, blocking external callers.

import { createClient } from '@supabase/supabase-js';
import { R2_PREFIX, r2Configured, deleteObject } from './_r2.js';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const CRON_SECRET = process.env.CRON_SECRET;
const STORAGE_BUCKET = 'diagnose-photos';
const RETENTION_HOURS = 7 * 24; // 7 days

export default async function handler(req, res) {
  // Auth — Vercel cron passes Authorization: Bearer <CRON_SECRET>
  const auth = req.headers.authorization || '';
  if (!CRON_SECRET || auth !== `Bearer ${CRON_SECRET}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE) {
    return res.status(500).json({ error: 'Server misconfigured' });
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE);
  const cutoff = new Date(Date.now() - RETENTION_HOURS * 60 * 60 * 1000).toISOString();

  // Find old rows + their media paths
  const { data: oldRows, error: selectErr } = await supabase
    .from('diagnose_submissions')
    .select('id, photo_paths, video_path')
    .lt('created_at', cutoff);

  if (selectErr) {
    console.error('Cleanup select failed:', selectErr);
    return res.status(500).json({ error: 'Select failed' });
  }

  // Sweep orphaned uploads (e.g. a video uploaded but the form never submitted,
  // so no row points at it). Files live in YYYY-MM-DD/ folders; once a whole
  // day's folder is older than the cutoff, everything in it can go.
  const orphansRemoved = await sweepOldFolders(supabase, cutoff);

  if (!oldRows || oldRows.length === 0) {
    console.log(`cleanup: 0 rows, ${orphansRemoved} old files swept`);
    return res.status(200).json({ deleted: 0, mediaRemoved: 0, orphansRemoved });
  }

  // Collect every storage path to delete
  // Videos stored as "r2:<key>" live in Cloudflare R2; anything else is Supabase
  const isR2 = p => typeof p === 'string' && p.startsWith(R2_PREFIX);
  const allPaths = oldRows.flatMap(row => [
    ...(Array.isArray(row.photo_paths) ? row.photo_paths : []),
    isR2(row.video_path) ? null : row.video_path
  ].filter(Boolean));
  const r2Keys = oldRows.map(r => r.video_path).filter(isR2).map(p => p.slice(R2_PREFIX.length));

  // R2 videos (the bucket's lifecycle rule is the backstop if this fails)
  let videosRemoved = 0;
  if (r2Keys.length > 0 && r2Configured()) {
    for (const key of r2Keys) {
      try { await deleteObject(key); videosRemoved++; }
      catch (err) { console.error('R2 video delete failed:', key, err); }
    }
  }

  // Delete storage objects (Supabase accepts batch)
  let mediaRemoved = 0;
  if (allPaths.length > 0) {
    const { data: removeData, error: removeErr } = await supabase.storage
      .from(STORAGE_BUCKET)
      .remove(allPaths);
    if (removeErr) console.error('Storage remove failed:', removeErr);
    else mediaRemoved = removeData?.length || 0;
  }

  // Delete the DB rows
  const { error: deleteErr } = await supabase
    .from('diagnose_submissions')
    .delete()
    .lt('created_at', cutoff);

  if (deleteErr) {
    console.error('Cleanup delete failed:', deleteErr);
    return res.status(500).json({ error: 'Delete failed', mediaRemoved });
  }

  console.log(`cleanup: ${oldRows.length} rows, ${mediaRemoved} files, ${videosRemoved} R2 videos, ${orphansRemoved} old files swept`);
  return res.status(200).json({
    deleted: oldRows.length,
    mediaRemoved,
    videosRemoved,
    orphansRemoved,
    cutoff
  });
}

async function sweepOldFolders(supabase, cutoffIso) {
  const cutoff = new Date(cutoffIso).getTime();
  let removed = 0;
  try {
    const { data: top, error } = await supabase.storage.from(STORAGE_BUCKET).list('', { limit: 1000 });
    if (error) { console.error('Orphan sweep list failed:', error); return 0; }
    for (const entry of top || []) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.name)) continue;
      const folderEnd = new Date(`${entry.name}T00:00:00Z`).getTime() + 24 * 60 * 60 * 1000;
      if (!(folderEnd < cutoff)) continue;
      // Remove in pages until the folder is empty
      for (let guard = 0; guard < 50; guard++) {
        const { data: files, error: listErr } = await supabase.storage.from(STORAGE_BUCKET).list(entry.name, { limit: 1000 });
        if (listErr || !files || files.length === 0) break;
        const paths = files.filter(f => f.id).map(f => `${entry.name}/${f.name}`);
        if (paths.length === 0) break;
        const { data: gone, error: rmErr } = await supabase.storage.from(STORAGE_BUCKET).remove(paths);
        if (rmErr) { console.error('Orphan sweep remove failed:', rmErr); break; }
        removed += gone?.length || 0;
      }
    }
  } catch (err) {
    console.error('Orphan sweep failed:', err);
  }
  return removed;
}
