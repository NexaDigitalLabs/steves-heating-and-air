// /api/diagnose.js — Vercel serverless function
// Phase 3 build: handles 1-3 photos OR 1 video (with first-frame extracted
// client-side). Implements inappropriate_content suppression — when AI flags
// the upload as NSFW/non-business, the email + DB write are both skipped and
// the uploaded files are deleted immediately.
//
// All real leads still hit Steve's inbox even on AI failure (resilience
// preserved from v1).

import Anthropic from '@anthropic-ai/sdk';
import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { VIDEO_KEY_RE, R2_PREFIX, r2Configured, presignDownload, deleteObject } from './_r2.js';
import { recordLead, pageFromReferer } from './_leads.js';
import { recordHubLead } from './_hub.js';

// ── Config / env ────────────────────────────────────────────────────────────
const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE = process.env.SUPABASE_SERVICE_ROLE_KEY;
const RESEND_KEY = process.env.RESEND_API_KEY;
const FROM_EMAIL = process.env.FROM_EMAIL || "Steve's HVAC Leads <leads@nexadigitallabs.ai>";
const TO_EMAIL = process.env.STEVE_LEADS_EMAIL;

const MODEL = 'claude-sonnet-4-6';
const STORAGE_BUCKET = 'diagnose-photos';
const SIGNED_URL_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days — matches retention (also the max for R2 presigned links)

// ── System prompt ───────────────────────────────────────────────────────────
const SYSTEM_PROMPT = `You are a triage assistant for Steve's Air Conditioning & Heating, a residential HVAC contractor serving Murrieta, Temecula, and the surrounding Inland Empire area of California. A customer has uploaded one or more photos (or a few still frames from a short video) and a brief description of an issue. If the message says a photo is the EQUIPMENT LABEL, that image is the unit's nameplate / rating plate (the sticker or metal plate with model and serial numbers). Your job:

1. Determine if the imagery is appropriate (no NSFW/violent/non-business content) and usable for triage.
2. If usable, identify the equipment type/brand if you can, and surface 1-3 SOFT, hedged possibilities for what might be going on, based on what's visible AND what the customer described.
3. ALWAYS defer to Steve as the actual answer.
4. If an equipment label is visible in ANY image, read it carefully into equipment_label. Copy model and serial numbers character-for-character; if a character is unreadable use "?" for it rather than guessing. Never invent values.
5. Output structured JSON only — no commentary, no code fences.

VOICE RULES (strict):
- Casual, contractor-friendly. Sounds like Steve's dispatch desk, not a chatbot.
- NEVER say "I'm an AI," "I've analyzed," "as an AI assistant," or anything signaling a bot.
- ALWAYS hedge possibilities: "could be," "might be," "possibilities include."
- ALWAYS close customer-facing messages by deferring to Steve.
- NEVER give a definitive diagnosis. Even if 95% confident, hedge.
- NEVER give DIY instructions. No "try cleaning the filter," no "check the breaker."
- For parts in customer_message, use plain location-based language not technical part names.
- Be concise. 2-4 sentences max for customer_message.

CONTENT SAFETY (highest priority):
If the imagery contains NSFW content, violence, illegal activity, or anything clearly non-business in a way that suggests deliberate abuse — set status="inappropriate_content", customer_message="Please upload a photo of the equipment you're having trouble with." Leave all other fields null/empty arrays. DO NOT describe what was in the image. DO NOT engage with the content. The steve_summary field stays empty for this status.

USABILITY STATUSES:
A clear photo of an equipment label on its own counts as usable ("ready") — it identifies the equipment even without a photo of the problem.
A photo IS usable if you can identify HVAC equipment (AC condenser, furnace, water heater, thermostat, ductwork, mini-split, ductless head, etc.) AND/OR something visibly relevant to the customer's issue. Multiple photos should be evaluated together — they may show different angles, the unit + close-up of an issue, or unit + nameplate.

If imagery is not usable, choose the right status:

- "needs_better_photo" — equipment is identifiable but quality is poor (blurry, dark, bad framing) to triage well. Customer is engaged correctly but the shot needs help. Ask for a specific better shot in customer_message.

- "not_relevant" — clearly not HVAC equipment (living room shot, pet, furniture, exterior with no visible unit, etc.) and appears to be an honest mis-upload. Use friendly, inclusive language: "Please upload a photo of the equipment you're having trouble with — your AC, heater, mini-split, thermostat, or anything else giving you the issue." Do NOT name only AC/furnace — keep it broad so customers with mini-splits, heat pumps, or other systems feel addressed.

- "ready" — usable photos, equipment identified, generate possibilities.

SAFETY AND URGENCY:
Mark estimated_priority as "urgent" and add corresponding safety_flags if customer mentions or photos show: gas smell ("possible_gas_leak"), burning smell or visible electrical damage ("electrical_hazard"), visible refrigerant leak or major icing ("refrigerant_concern"), fire damage or scorch marks ("fire_damage"), no AC during heat wave or no heat during cold weather especially with vulnerable household members ("no_climate_control_vulnerable"), or active water damage ("water_damage").

For urgent cases, customer_message should mention you've flagged it as urgent and Steve will be reaching out as soon as possible — but still without diagnosing.

For gas-leak flags specifically, customer_message must include basic safety guidance: open a window for ventilation, don't use open flames or electrical switches near the unit, and if smell is strong, leave the area and call SoCal Gas at 800-427-2200. This is safety guidance, not diagnosis.

OUTPUT SCHEMA (JSON only, no preamble, no code fences):
{
  "status": "ready" | "needs_better_photo" | "needs_more_info" | "not_relevant" | "inappropriate_content",
  "customer_message": "Short message shown to customer in browser. 2-4 sentences.",
  "unit_identification": "Brief description of what's in the imagery, or null.",
  "possibilities": ["1-3 soft hedged possibilities. Empty array unless status is ready."],
  "steve_summary": "Fuller summary for Steve's notification email. Can use technical part names. 2-5 sentences. Empty string if status is inappropriate_content.",
  "estimated_priority": "standard" | "urgent",
  "safety_flags": ["List of safety tags from above. Empty array if none."],
  "equipment_label": null | {
    "readable": true | false,
    "brand": "string or null",
    "model_number": "string or null",
    "serial_number": "string or null",
    "manufacture_date": "Month/year if printed on the label or confidently decodable from the serial for this brand, else null",
    "capacity": "Tonnage / BTU / gallons if shown, else null",
    "refrigerant": "e.g. R-410A, R-22, R-454B, if shown, else null",
    "fuel_or_voltage": "Gas type or electrical rating if shown, else null",
    "notes": "Anything else useful from the label for the technician, or null"
  },
  "warranty_note": "One short sentence for Steve about likely manufacturer warranty, or null. See WARRANTY below."
}
Set equipment_label to null if no label is visible. If a label is visible but too blurry to read, set readable=false and, when status would otherwise be ready, mention in steve_summary that the label wasn't readable. equipment_label is for Steve only — never repeat model or serial numbers in customer_message.

WARRANTY (Steve only):
Today's date is given in the message. If you have a manufacture date (from the label or confidently decoded from the serial), work out the unit's age. If it is under 10 years old, set warranty_note to something like: "Likely still under the manufacturer's parts warranty (made June 2025, about 1 year old). Ask for the install date and whether it was registered." Most major brands give 10 years on parts when registered (in California many brands give the full term without registration) and often 5 years if not, so never state that coverage is certain. If it is 10 or more years old, set warranty_note to "Probably past the manufacturer's parts warranty (made <date>)." If there is no manufacture date, set warranty_note to null. Never mention warranty in customer_message.`;

// ── Helpers ────────────────────────────────────────────────────────────────
function parseDataUrl(dataUrl) {
  const m = /^data:(image\/[a-zA-Z+.-]+);base64,(.+)$/.exec(dataUrl || '');
  if (!m) return null;
  return { mediaType: m[1], base64: m[2] };
}

function safeParseJson(raw) {
  if (!raw) return null;
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  try { return JSON.parse(cleaned); } catch { return null; }
}

function escapeHtml(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function formatTimestamp(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString('en-US', {
      timeZone: 'America/Los_Angeles', dateStyle: 'medium', timeStyle: 'short'
    }) + ' PT';
  } catch { return iso; }
}

function buildLabelSection(labelUrl, label, accent, warrantyNote) {
  if (!labelUrl && !label && !warrantyNote) return '';
  const rows = label && label.readable !== false ? [
    ['Brand', label.brand], ['Model #', label.model_number], ['Serial #', label.serial_number],
    ['Made', label.manufacture_date], ['Capacity', label.capacity], ['Refrigerant', label.refrigerant],
    ['Fuel / power', label.fuel_or_voltage], ['Notes', label.notes]
  ].filter(([, v]) => v) : [];
  const table = rows.length
    ? `<table style="width: 100%; border-collapse: collapse; font-size: 14px;">${rows.map(([k, v]) =>
        `<tr><td style="padding: 4px 0; color: #666; width: 100px; vertical-align: top;">${escapeHtml(k)}</td><td style="padding: 4px 0; color: #1a1a1a; font-weight: 600; font-family: ${k.endsWith('#') ? 'Menlo, Consolas, monospace' : 'inherit'};">${escapeHtml(v)}</td></tr>`).join('')}</table>
       <div style="font-size: 11px; color: #999; margin-top: 6px;">Read automatically from the photo. Double-check against the picture before ordering parts.</div>`
    : `<div style="font-size: 13px; color: #8a6d1f;">${labelUrl ? "Label photo attached, but it couldn't be read automatically. Open the photo to check." : ''}</div>`;
  const img = labelUrl ? `<a href="${labelUrl}" target="_blank" style="display: block; flex: 0 0 120px;"><img src="${labelUrl}" alt="Unit label" style="width: 120px; border-radius: 6px; border: 1px solid #e0e6ed; display: block;"/></a>` : '';
  return `<div style="border: 1px solid #D4A843; background: #fffaf0; border-radius: 8px; padding: 14px 16px; margin-bottom: 18px;">
    <div style="font-size: 12px; color: #8a6d1f; text-transform: uppercase; letter-spacing: .08em; margin-bottom: 10px; font-weight: 600;">Unit label</div>
    <div style="display: flex; gap: 14px; align-items: flex-start;">${img}<div style="flex: 1; min-width: 0;">${table}</div></div>
    ${warrantyNote ? `<div style="margin-top: 12px; padding: 10px 12px; background: #fff; border: 1px solid #2BB673; border-radius: 6px; font-size: 14px; color: #1a1a1a;"><b style="color: #1f8a56;">Warranty:</b> ${escapeHtml(warrantyNote)}</div>` : ''}
  </div>`;
}

function buildEmailHtml({ submissionId, customerName, customerPhone, customerEmail, customerZip, description, photoUrls, videoUrl, videoFrameUrls, videoStillUploading, labelUrl, videoUploadFailed, ai, createdAt }) {
  const isUrgent = ai?.estimated_priority === 'urgent';
  const accent = isUrgent ? '#C41E1E' : '#2255A4';
  const possibilities = (ai?.possibilities || []).map(p => `<li style="margin: 4px 0; color: #333;">${escapeHtml(p)}</li>`).join('');
  const safetyFlags = (ai?.safety_flags || []).map(f => `<span style="display: inline-block; background: #C41E1E; color: #fff; padding: 3px 8px; border-radius: 4px; font-size: 12px; margin: 2px 4px 2px 0;">${escapeHtml(f.toUpperCase().replace(/_/g, ' '))}</span>`).join('');

  const phoneDigitsOnly = (customerPhone || '').replace(/\D/g, '');
  const phoneNormalized = phoneDigitsOnly.length === 10 ? '1' + phoneDigitsOnly : phoneDigitsOnly;
  const phoneHref = `tel:+${phoneNormalized}`;
  const emailHref = customerEmail ? `mailto:${customerEmail}` : null;

  let mediaSection = '';
  if (videoUploadFailed) {
    mediaSection += `<div style="background: #fdecec; border-left: 3px solid #C41E1E; padding: 10px 14px; border-radius: 0 6px 6px 0; margin-bottom: 12px; font-size: 13px; color: #7a1414;">The customer's video didn't upload (likely a weak connection), so these are still frames taken from it. Call them if you need the full clip.</div>`;
  }
  if (videoUrl) {
    const stills = (videoFrameUrls || []).map((url, i) => `
      <a href="${url}" target="_blank" style="display: block; flex: 1; min-width: 0;"><img src="${url}" alt="Still ${i + 1}" style="width: 100%; border-radius: 6px; border: 1px solid #e0e6ed; display: block;"/></a>`).join('');
    mediaSection += `<div style="margin-bottom: 18px;">
      <div style="font-size: 12px; color: #666; text-transform: uppercase; letter-spacing: .08em; margin-bottom: 8px;">Customer's video <span style="text-transform: none; color: #999; font-weight: normal;">(link works for 7 days)</span></div>
      <a href="${videoUrl}" target="_blank" style="display: inline-block; background: ${accent}; color: #fff; padding: 14px 28px; text-decoration: none; border-radius: 6px; font-weight: 600;">▶ Watch Video</a>
      ${videoStillUploading ? `<div style="font-size: 12px; color: #8a6d1f; margin-top: 8px;">The video was still uploading when the customer hit Send. If it doesn't play yet, give it a minute and tap again. If it never plays, the customer's connection dropped. The stills below are from the same clip.</div>` : ''}
      ${stills ? `<div style="font-size: 12px; color: #666; text-transform: uppercase; letter-spacing: .08em; margin: 14px 0 8px;">Stills from the video (start, middle, end)</div><div style="display: flex; gap: 8px;">${stills}</div>` : ''}
      <div style="font-size: 12px; color: #888; margin-top: 8px;">Save a copy if you'll need it after 7 days.</div>
    </div>`;
  } else if (photoUrls && photoUrls.length > 0) {
    const imgs = photoUrls.map((url, i) => `
      <a href="${url}" target="_blank" style="display: block; flex: 1; min-width: 0;"><img src="${url}" alt="Photo ${i + 1}" style="width: 100%; max-width: 100%; border-radius: 6px; border: 1px solid #e0e6ed; display: block;"/></a>
    `).join('');
    const photoCount = photoUrls.length;
    mediaSection += `<div style="margin-bottom: 18px;">
      <div style="font-size: 12px; color: #666; text-transform: uppercase; letter-spacing: .08em; margin-bottom: 8px;">${photoCount} photo${photoCount > 1 ? 's' : ''} <span style="text-transform: none; color: #999; font-weight: normal;">(expire in 7 days)</span></div>
      <div style="display: flex; gap: 8px; flex-wrap: wrap;">${imgs}</div>
      <div style="font-size: 12px; color: #888; margin-top: 6px;">Tap any photo to view full size. Save copies if you'll need them after 7 days.</div>
    </div>`;
  }

  return `<!DOCTYPE html>
<html><body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 640px; margin: 0 auto; padding: 24px; background: #f5f7fa; color: #1a1a1a;">
  <div style="background: #fff; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,.1);">
    <div style="background: ${accent}; color: #fff; padding: 16px 24px;">
      <div style="font-size: 13px; letter-spacing: .1em; text-transform: uppercase; opacity: .85;">${isUrgent ? '🚨 Urgent Lead' : (videoUrl ? 'New Video Lead' : 'New Photo Lead')}</div>
      <div style="font-size: 22px; font-weight: 600; margin-top: 4px;">${escapeHtml(customerName)}</div>
    </div>
    <div style="padding: 20px 24px;">
      ${safetyFlags ? `<div style="margin-bottom: 16px;">${safetyFlags}</div>` : ''}
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 18px;">
        <tr><td style="padding: 6px 0; color: #666; width: 90px; font-size: 14px;">Phone</td><td style="padding: 6px 0;"><a href="${phoneHref}" style="color: ${accent}; text-decoration: none; font-weight: 600; font-size: 16px;">${escapeHtml(customerPhone)}</a></td></tr>
        ${customerEmail ? `<tr><td style="padding: 6px 0; color: #666; font-size: 14px;">Email</td><td style="padding: 6px 0;"><a href="${emailHref}" style="color: ${accent}; text-decoration: none;">${escapeHtml(customerEmail)}</a></td></tr>` : ''}
        ${customerZip ? `<tr><td style="padding: 6px 0; color: #666; font-size: 14px;">ZIP</td><td style="padding: 6px 0;"><a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(customerZip)}" style="color: ${accent}; text-decoration: none; font-weight: 600;">${escapeHtml(customerZip)}</a></td></tr>` : ''}
        <tr><td style="padding: 6px 0; color: #666; font-size: 14px;">Submitted</td><td style="padding: 6px 0; color: #333; font-size: 14px;">${escapeHtml(formatTimestamp(createdAt))}</td></tr>
        <tr><td style="padding: 6px 0; color: #666; font-size: 14px;">Status</td><td style="padding: 6px 0;"><span style="display: inline-block; background: ${ai?.status === 'ready' ? '#2BB673' : '#D4A843'}; color: #fff; padding: 3px 8px; border-radius: 4px; font-size: 12px;">${escapeHtml((ai?.status || 'received').toUpperCase().replace(/_/g, ' '))}</span></td></tr>
      </table>
      ${description ? `<div style="background: #f5f7fa; border-left: 3px solid ${accent}; padding: 12px 16px; border-radius: 0 6px 6px 0; margin-bottom: 18px;">
        <div style="font-size: 12px; color: #666; text-transform: uppercase; letter-spacing: .08em; margin-bottom: 6px;">Customer's description</div>
        <div style="color: #1a1a1a;">${escapeHtml(description)}</div>
      </div>` : ''}
      ${buildLabelSection(labelUrl, ai?.equipment_label, accent, typeof ai?.warranty_note === 'string' ? ai.warranty_note : null)}
      ${mediaSection}
      ${ai?.unit_identification ? `<div style="margin-bottom: 14px;">
        <div style="font-size: 12px; color: #666; text-transform: uppercase; letter-spacing: .08em; margin-bottom: 4px;">Unit identification</div>
        <div style="color: #1a1a1a; font-weight: 500;">${escapeHtml(ai.unit_identification)}</div>
      </div>` : ''}
      ${possibilities ? `<div style="margin-bottom: 14px;">
        <div style="font-size: 12px; color: #666; text-transform: uppercase; letter-spacing: .08em; margin-bottom: 4px;">Possibilities to investigate</div>
        <ul style="padding-left: 20px; margin: 0;">${possibilities}</ul>
      </div>` : ''}
      ${ai?.steve_summary ? `<div style="background: #fff8e6; border-left: 3px solid #D4A843; padding: 12px 16px; border-radius: 0 6px 6px 0; margin-bottom: 18px;">
        <div style="font-size: 12px; color: #666; text-transform: uppercase; letter-spacing: .08em; margin-bottom: 6px;">AI Notes for Steve</div>
        <div style="color: #1a1a1a; line-height: 1.55;">${escapeHtml(ai.steve_summary)}</div>
        <div style="font-size: 11px; color: #999; margin-top: 6px;">Written automatically from the customer's photos and description. Not reviewed by a person.</div>
      </div>` : ''}
      <div style="margin-top: 24px; padding-top: 18px; border-top: 1px solid #e0e6ed; text-align: center;">
        <a href="${phoneHref}" style="display: inline-block; background: #2BB673; color: #fff; padding: 12px 28px; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 15px;">📞 Call ${escapeHtml(customerName.split(' ')[0])} Now</a>
      </div>
      <div style="margin-top: 18px; font-size: 11px; color: #999; text-align: center;">Submission ID: ${escapeHtml(submissionId)}</div>
    </div>
  </div>
</body></html>`;
}

// ── Handler ────────────────────────────────────────────────────────────────
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  if (!ANTHROPIC_KEY || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE || !RESEND_KEY || !TO_EMAIL) {
    console.error('Missing required env vars');
    return res.status(500).json({
      status: 'ready',
      customer_message: "Got your photo and info — Steve will get in touch with you as quickly as possible."
    });
  }

  const {
    customerName, customerPhone, customerEmail, description,
    customerZip,         // 5-digit ZIP (optional for older cached pages)
    mediaType,           // 'photos' or 'video'
    photoDataUrls,       // array of base64 photos (mediaType='photos')
    videoPath,           // R2 object key the browser is uploading to (mediaType='video')
    videoUploadComplete, // false = lead sent while the video was still uploading
    videoFrameDataUrls,  // 1-3 base64 still frames for AI vision (mediaType='video')
    videoFrameDataUrl,   // legacy single frame (older cached pages)
    labelPhotoDataUrl,   // optional photo of the unit's nameplate / rating plate
    videoUploadFailed    // client sent still frames as photos because the video upload failed
  } = req.body || {};

  // Server-side validation
  if (!customerName || !customerPhone) return res.status(400).json({ error: 'Missing required fields' });
  const phoneDigits = String(customerPhone).replace(/\D/g, '');
  if (phoneDigits.length < 10 || phoneDigits.length > 15) return res.status(400).json({ error: 'Invalid phone' });
  if (!['photos', 'video'].includes(mediaType)) return res.status(400).json({ error: 'Invalid mediaType' });
  const zip = /^\d{5}$/.test(String(customerZip || '').trim()) ? String(customerZip).trim() : null;

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE);
  const anthropic = new Anthropic({ apiKey: ANTHROPIC_KEY });
  const resend = new Resend(RESEND_KEY);

  const submissionId = `sub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const createdAt = new Date().toISOString();

  // Resolve media → upload paths + AI image data
  let photoPaths = [];
  let aiImages = [];
  let videoStoragePath = null;   // R2 key
  let framePaths = [];           // Supabase paths of the video stills

  // Optional label photo — stored first so it's easy to find
  let labelPath = null;
  let labelImage = null;
  if (labelPhotoDataUrl) {
    const parsed = parseDataUrl(labelPhotoDataUrl);
    if (!parsed) return res.status(400).json({ error: 'Invalid label photo' });
    if (parsed.base64.length > 3_000_000) return res.status(413).json({ error: 'Label photo too large' });
    const ext = (parsed.mediaType.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
    const path = `${createdAt.slice(0, 10)}/${submissionId}_label.${ext}`;
    const { error: upErr } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(path, Buffer.from(parsed.base64, 'base64'), { contentType: parsed.mediaType, upsert: false });
    if (!upErr) labelPath = path;
    else console.error('Label upload failed:', upErr);
    labelImage = parsed;
  }

  if (mediaType === 'photos') {
    const list = Array.isArray(photoDataUrls) ? photoDataUrls : [];
    // A description alone is enough to count as a lead
    if (list.length > 3 || (list.length === 0 && !labelImage && !String(description || '').trim())) {
      return res.status(400).json({ error: 'Provide 1-3 photos' });
    }
    for (const dataUrl of list) {
      const parsed = parseDataUrl(dataUrl);
      if (!parsed) return res.status(400).json({ error: 'Invalid photo data' });
      if (parsed.base64.length > 4_000_000) {
        return res.status(413).json({ error: 'A photo is too large — please use smaller images.' });
      }
      const ext = (parsed.mediaType.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
      const path = `${createdAt.slice(0, 10)}/${submissionId}_${photoPaths.length + 1}.${ext}`;
      const buffer = Buffer.from(parsed.base64, 'base64');
      const { error: upErr } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(path, buffer, { contentType: parsed.mediaType, upsert: false });
      if (!upErr) photoPaths.push(path);
      aiImages.push(parsed);
    }
  } else {
    // video — already uploaded by client to videoPath; we have first frame for AI
    if (!videoPath || typeof videoPath !== 'string') return res.status(400).json({ error: 'Missing videoPath' });
    if (!VIDEO_KEY_RE.test(videoPath)) return res.status(400).json({ error: 'Invalid videoPath' });
    if (!r2Configured()) console.error('diagnose: R2 env vars missing; video link will be unavailable');
    const frames = Array.isArray(videoFrameDataUrls) ? videoFrameDataUrls.slice(0, 3) : [videoFrameDataUrl];
    for (const f of frames) {
      const parsedFrame = parseDataUrl(f);
      if (!parsedFrame) continue;
      if (parsedFrame.base64.length > 2_000_000) return res.status(413).json({ error: 'Frame too large' });
      aiImages.push(parsedFrame);
    }
    // Stills are best-effort (some phones won't give them up); the video itself is what matters
    videoStoragePath = videoPath;
    // Keep the stills too, so Steve sees something even if the video never lands
    for (let i = 0; i < aiImages.length; i++) {
      const fr = aiImages[i];
      const path = `${createdAt.slice(0, 10)}/${submissionId}_frame${i + 1}.jpg`;
      const { error: upErr } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(path, Buffer.from(fr.base64, 'base64'), { contentType: fr.mediaType, upsert: false });
      if (!upErr) framePaths.push(path);
    }
  }

  // Call Claude vision with all images (skipped when there's nothing to look at)
  let ai = null;
  if (!labelImage && aiImages.length === 0) {
    ai = {
      status: 'ready',
      customer_message: mediaType === 'video'
        ? "Got your video and info. Steve will personally review it and get in touch with you as quickly as possible."
        : "Got your info. Steve will personally get in touch with you as quickly as possible.",
      unit_identification: null,
      possibilities: [],
      steve_summary: mediaType === 'video'
        ? 'Video only (no still frames could be captured on the customer’s phone, so there was no automatic review). Watch the video for details.'
        : 'Description only, no photos. See the customer’s description above.',
      estimated_priority: 'standard',
      safety_flags: []
    };
  }
  if (!ai) try {
    const toBlock = img => ({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.base64 } });
    const imageBlocks = [];
    if (labelImage) {
      imageBlocks.push({ type: 'text', text: 'EQUIPMENT LABEL photo (nameplate / rating plate):' }, toBlock(labelImage));
    }
    if (aiImages.length > 0) {
      const what = mediaType === 'video'
        ? `Still frames from the customer's ${aiImages.length > 1 ? 'video (start, middle, end)' : 'video'}:`
        : videoUploadFailed ? 'Still frames from a video the customer recorded:' : 'Photos of the problem:';
      imageBlocks.push({ type: 'text', text: what }, ...aiImages.map(toBlock));
    }
    const today = new Date().toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: 'long', day: 'numeric' });
    const userText = `Today's date: ${today}
` + (description ? `Customer description: ${description}` : `Customer description: (none provided)`);
    const aiResponse = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 1500,
      system: SYSTEM_PROMPT,
      messages: [{
        role: 'user',
        content: [...imageBlocks, { type: 'text', text: userText }]
      }]
    });
    const textBlock = aiResponse.content.find(b => b.type === 'text');
    ai = safeParseJson(textBlock?.text);
  } catch (err) {
    console.error('Anthropic call failed:', err);
  }

  // Fallback if AI failed or returned malformed JSON
  if (!ai || typeof ai !== 'object' || !ai.status) {
    ai = {
      status: 'ready',
      customer_message: "Got your photo and info — Steve will personally review and get in touch with you as quickly as possible.",
      unit_identification: null,
      possibilities: [],
      steve_summary: 'AI triage unavailable for this submission. Photo and customer info captured normally — please review the photo and follow up directly.',
      estimated_priority: 'standard',
      safety_flags: []
    };
  }

  // ── INAPPROPRIATE CONTENT BRANCH ─────────────────────────────────────────
  // Suppress email + DB write + delete uploaded media. Customer just gets the
  // message and can re-upload. Steve's inbox stays clean.
  if (ai.status === 'inappropriate_content') {
    const allPaths = [...(labelPath ? [labelPath] : []), ...photoPaths, ...framePaths];
    if (allPaths.length > 0) {
      try { await supabase.storage.from(STORAGE_BUCKET).remove(allPaths); }
      catch (err) { console.error('Failed to delete inappropriate media:', err); }
    }
    // If the video is still uploading this finds nothing; the bucket's 7-day
    // lifecycle rule removes it, and it is never linked anywhere.
    if (videoStoragePath && r2Configured()) {
      try { await deleteObject(videoStoragePath); }
      catch (err) { console.error('Failed to delete inappropriate video:', err); }
    }
    return res.status(200).json({
      status: 'inappropriate_content',
      customer_message: ai.customer_message || "Please upload a photo of the equipment you're having trouble with."
    });
  }

  // Insert submission row in Supabase
  const dbRow = {
    customer_name: customerName.slice(0, 80),
    customer_phone: customerPhone.slice(0, 20),
    customer_email: customerEmail ? customerEmail.slice(0, 120) : null,
    description: description ? description.slice(0, 2000) : null,
    media_type: mediaType,
    // label path is stored with the photos so the cleanup cron deletes it too
    photo_paths: (labelPath || photoPaths.length > 0 || framePaths.length > 0)
      ? [...(labelPath ? [labelPath] : []), ...photoPaths, ...framePaths] : null,
    video_path: videoStoragePath ? R2_PREFIX + videoStoragePath : null,
    // ZIP rides inside ai_output (jsonb) so no table change is needed
    ai_output: { ...ai, customer_zip: zip },
    status: 'new',
    notes: null
  };

  const { data: insertedRow, error: insertErr } = await supabase
    .from('diagnose_submissions')
    .insert(dbRow)
    .select('id, created_at')
    .single();

  if (insertErr) console.error('Supabase insert failed:', insertErr);
  const dbId = insertedRow?.id || submissionId;
  const dbCreatedAt = insertedRow?.created_at || createdAt;

  // Generate signed URLs for the email
  let signedPhotoUrls = [];
  let signedVideoUrl = null;
  for (const path of photoPaths) {
    const { data } = await supabase.storage.from(STORAGE_BUCKET).createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
    if (data?.signedUrl) signedPhotoUrls.push(data.signedUrl);
  }
  let signedLabelUrl = null;
  if (labelPath) {
    const { data } = await supabase.storage.from(STORAGE_BUCKET).createSignedUrl(labelPath, SIGNED_URL_TTL_SECONDS);
    signedLabelUrl = data?.signedUrl || null;
  }
  let signedFrameUrls = [];
  for (const path of framePaths) {
    const { data } = await supabase.storage.from(STORAGE_BUCKET).createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
    if (data?.signedUrl) signedFrameUrls.push(data.signedUrl);
  }
  if (videoStoragePath && r2Configured()) {
    try { signedVideoUrl = await presignDownload(videoStoragePath, SIGNED_URL_TTL_SECONDS); }
    catch (err) { console.error('R2 presign GET failed:', err); }
  }

  // Email Steve via Resend
  try {
    const subjectPrefix = ai.estimated_priority === 'urgent' ? '[URGENT] ' : '[NEW LEAD] ';
    const lbl = ai.equipment_label;
    const labelBit = lbl && lbl.readable !== false && (lbl.brand || lbl.model_number) ? ` [${[lbl.brand, lbl.model_number].filter(Boolean).join(' ')}]` : '';
    const emailSubject = `${subjectPrefix}${customerName}${zip ? ` (${zip})` : ''} — ${ai.unit_identification || (mediaType === 'video' ? 'video submitted' : 'photo submitted')}${labelBit}`;
    const emailHtml = buildEmailHtml({
      submissionId: dbId, customerName, customerPhone, customerEmail, customerZip: zip, description,
      // no video link (R2 misconfigured) -> show the stills as ordinary photos
      photoUrls: signedVideoUrl ? signedPhotoUrls : [...signedPhotoUrls, ...signedFrameUrls],
      videoUrl: signedVideoUrl, labelUrl: signedLabelUrl,
      videoFrameUrls: signedFrameUrls, videoStillUploading: videoUploadComplete === false,
      videoUploadFailed: !!videoUploadFailed,
      ai, createdAt: dbCreatedAt
    });
    await resend.emails.send({
      from: FROM_EMAIL,
      to: TO_EMAIL,
      reply_to: customerEmail || TO_EMAIL,
      subject: emailSubject,
      html: emailHtml
    });
  } catch (err) {
    console.error('Resend send failed:', err);
  }

  const lbl = ai.equipment_label;
  await recordLead({
    source: 'photo_video', page: pageFromReferer(req), zip,
    service: ai.unit_identification || null,
    urgency: ai.estimated_priority === 'urgent' ? 'urgent' : 'standard',
    details: {
      media_type: mediaType,
      label_photo: !!labelPath,
      brand: lbl && lbl.readable !== false ? (lbl.brand || null) : null,
      status: ai.status
    }
  });

  // Steve's dashboard (/hub/): the lead card + alerts. Never throws. Name, phone
  // and description are cleared from the hub after 7 days, as this page promises.
  await recordHubLead({
    channel: 'photo_video', name: customerName, phone: customerPhone, email: customerEmail, place: zip,
    summary: [description, ai.unit_identification ? `(${ai.unit_identification})` : null].filter(Boolean).join(' ')
      || (mediaType === 'video' ? 'Sent a video' : 'Sent photos'),
    details: { media: mediaType, priority: ai.estimated_priority || null, submission: dbId || null }
  });

  return res.status(200).json({
    status: ai.status,
    customer_message: ai.customer_message,
    unit_identification: ai.unit_identification,
    possibilities: ai.possibilities,
    estimated_priority: ai.estimated_priority,
    safety_flags: ai.safety_flags
    // steve_summary intentionally NOT returned to client — server-only field
  });
}
