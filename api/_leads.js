// /api/_leads.js — shared lead log for the future analytics dashboard (not a route:
// Vercel skips files in api/ that start with an underscore).
//
// Every lead (quote form, photo/video, chat) adds one row to the Supabase `leads`
// table so the dashboard can count where leads come from over time. The table is
// created by db/leads.sql.
//
// Deliberately NO personal details (name, phone, email, photos): those stay in
// Steve's email only, and /diagnose promises customers their info is deleted after
// 7 days. The log keeps source, page, ZIP and service type, which is all the
// dashboard needs.
//
// recordLead() never throws and gives up after 3 seconds, so a missing table or a
// Supabase outage can never slow down or break a customer's submission.

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SOURCES = ['quote', 'photo_video', 'chat'];

let client = null;

function clip(v, n) {
  if (v == null || v === '') return null;
  return String(v).slice(0, n);
}

// Path of the page the customer was on, from the Referer header ("/murrieta/").
export function pageFromReferer(req) {
  try {
    const ref = req?.headers?.referer || req?.headers?.referrer;
    return ref ? new URL(ref).pathname.slice(0, 200) : null;
  } catch {
    return null;
  }
}

export async function recordLead({ source, page, zip, service, urgency, details } = {}) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE || !SOURCES.includes(source)) return;
  try {
    client = client || createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE, { auth: { persistSession: false } });
    const row = {
      source,
      page: clip(page, 200),
      zip: /^\d{5}$/.test(String(zip || '')) ? String(zip) : null,
      service: clip(service, 80),
      urgency: clip(urgency, 16),
      details: details && typeof details === 'object' ? details : null
    };
    const insert = client.from('leads').insert(row).then(({ error }) => {
      if (error) console.error('[leads] insert failed (has db/leads.sql been run?):', error.message);
    });
    const timeout = new Promise(resolve => setTimeout(resolve, 3000));
    await Promise.race([insert, timeout]);
  } catch (err) {
    console.error('[leads] insert error:', err?.message || err);
  }
}
