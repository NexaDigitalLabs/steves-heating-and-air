// /api/socialmob.js — SocialMob delivers Steve's Facebook and Instagram messages here.
//
// SocialMob holds the Meta approvals, so it receives each message from Meta and
// POSTs it straight on to this address: { type: "message", conversation, message }
// with the header X-SocialMob-Signature: sha256=<HMAC of the raw body> made with
// the signing secret printed by SocialMob's `npm run inbox:website-key` (stored
// here as SOCIALMOB_SIGNING_SECRET). Anything without a valid signature is refused.
// The hourly catch-up in api/hub-sync.js fetches anything this missed.
//
// The same connection also brings jobs for the Our Work page:
// { type: "job", action: "upsert" | "remove", job } (api/_jobs.js; spec in
// Github Clones/socialmob-website-jobs-handoff.md).
//
// Web-style handler (Request -> Response) because the signature needs the exact
// raw body, before any JSON parsing.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { storeSocialMobItem } from './_hub.js';
import { storeJob } from './_jobs.js';

function validSignature(raw, header) {
  const secret = process.env.SOCIALMOB_SIGNING_SECRET;
  if (!secret || !header) return false;
  const want = Buffer.from(`sha256=${createHmac('sha256', secret).update(raw, 'utf8').digest('hex')}`);
  const got = Buffer.from(String(header).trim());
  return want.length === got.length && timingSafeEqual(want, got);
}

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export async function POST(request) {
  const raw = await request.text();
  if (raw.length > 200_000) return json(413, { error: 'Too large' });
  if (!validSignature(raw, request.headers.get('x-socialmob-signature'))) {
    return json(401, { error: 'Bad signature' });
  }
  let body;
  try { body = JSON.parse(raw); } catch { return json(400, { error: 'Bad JSON' }); }
  if (body?.type === 'job') {
    try {
      const r = await storeJob(body);
      if (r.error) return json(400, { error: r.error });
      return json(200, { ok: true, result: r.result });
    } catch (err) {
      console.error('[socialmob] job failed', err?.message || err);
      return json(500, { error: 'Could not store the job' });
    }
  }
  if (body?.type !== 'message') return json(200, { ok: true, ignored: true });

  try {
    const r = await storeSocialMobItem(body);
    return json(200, { ok: true, stored: !!r.isNew });
  } catch (err) {
    console.error('[socialmob] store failed', err?.message || err);
    // 500 makes SocialMob record the error; the hourly catch-up fetches it again.
    return json(500, { error: 'Could not store' });
  }
}

export function GET() {
  return json(405, { error: 'POST only' });
}
