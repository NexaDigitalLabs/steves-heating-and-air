# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Marketing site + lead-gen tooling for **Steve's Air Conditioning & Heating** (Murrieta, CA). Static HTML served by Vercel out of `public/`, plus five serverless functions in `api/`. No build step, no framework, no bundler — edits are deploy-ready as soon as they're saved.

## Business context

- **Phone:** (951) 634-3233 — hardcoded in chat fallback responses and across `public/`. Grep both directories if it ever changes.
- **Owner email:** stevesac_6708@yahoo.com — used in lead routing; Steve's wife is the primary recipient for `/diagnose` submissions.
- **Credentials:** CSLB-licensed (C-20). Not NATE-certified (Steve, 2026-12-08): never claim it. **612 five-star Google reviews** (as of last update — feel free to refresh from the live profile if a section calls for it).
- **Service area:** Murrieta, Temecula, Wildomar, Lake Elsinore, Menifee, Canyon Lake, Sun City, Winchester, French Valley, Perris.

### Service Area Business (SAB) rules — hard

Steve has no storefront and no public address. Treat the business as service-area-only:

- **40960 California Oaks Rd is a PO box. Never display it anywhere** — not in NAP, not in JSON-LD, not in footers, not in schema markup, not in metadata.
- Footer NAP must read exactly: **"Serving Murrieta, Temecula & SW Riverside County."**
- The chat system prompt forbids handing out a physical address or inviting in-person visits — preserve that if you touch the prompt.

## Locked language patterns

These are content conventions established across the build. Do not invent new variants:

- **FAQ + general CTA buttons:** `Call Steve`
- **Service card / category buttons:** `Call for [Service Name] Service` (e.g. `Call for AC Repair Service`)
- **Footer NAP:** `Serving Murrieta, Temecula & SW Riverside County.` (verbatim)
- **Image path convention:** `/images/...` — never `/public/images/...` (Vercel serves `public/` as root).

## Current build state

- **Sessions 1+2:** done. Core multi-page structure, shared assets, chatbot, quote, diagnose, all live.
- **Session 3 (in progress):** 4 city pages + 5 neighborhood pages + `/service-area/` hub.
- **Session 4 (planned):** strip remaining SPA patterns from homepage; final robots.txt and sitemap.xml pass.
- **Phase 3 (planned):** `/diagnose` AI photo triage upgrade — Pattern B: no diagnosis text shown to customer; structured JSON dispatched to stevesac_6708@yahoo.com; photos to Supabase Pro storage; liability disclaimers locked (do not soften without an explicit decision).

## Commands

```bash
# Local dev (requires `npm i -g vercel` once)
vercel dev                # serves public/ + /api at http://localhost:3000

# Deploy
git push                  # Vercel auto-deploys main (~30s)
```

There is **no test suite, no linter, and no build step**. Don't add one without asking — the simplicity is deliberate.

`npm install` only fetches deps used by the serverless functions (`@anthropic-ai/sdk`, `@supabase/supabase-js`, `resend`). The static pages have zero npm dependencies.

## Required environment variables

Set these in Vercel (Production/Preview/Development) and in `.env.local` for `vercel dev`:

| Var | Used by | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | `chat.js`, `diagnose.js` | Claude API access |
| `RESEND_API_KEY` | `quote.js`, `diagnose.js`, `chat.js` | Outbound email |
| `STEVE_LEADS_EMAIL` | `quote.js`, `diagnose.js`, `chat.js` | Inbox that receives leads |
| `FROM_EMAIL` | `quote.js`, `diagnose.js` | Optional override; defaults to `leads@nexadigitallabs.ai` |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | `diagnose.js`, `cleanup-old-submissions.js` | Photo storage (incl. label photo + video stills) + submission rows |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | `_r2.js` (used by `get-upload-url.js`, `diagnose.js`, `cleanup-old-submissions.js`) | Customer videos in Cloudflare R2 bucket `steves-diagnose-videos` (account "NexaAgent Social"). Token is Object Read & Write scoped to that bucket only. Bucket lifecycle delete rule must be 7 days (matches retention) and a CORS policy allowing PUT/GET. |
| `CRON_SECRET` | `cleanup-old-submissions.js` | Bearer token Vercel cron sends to authorize the hourly cleanup |

After editing env vars in Vercel, redeploy so functions pick them up.

## Architecture

### Static site (`public/`)

Vercel serves `public/` as the site root, so `public/images/logo.png` is reachable at `/images/logo.png` (never `/public/...`).

The site is a **multi-page static site** — each route is its own hand-written `index.html`. Top level: `/`, `/about/`, `/quote/`, `/diagnose/`, `/service-area/`, `/services/`, `/refrigerant-guide/`. Services have subpages (`/services/air-conditioning/`, `/services/furnaces/`, etc.), and city pages have neighborhood subpages (`/murrieta/bear-creek/`, `/temecula/redhawk/`, …). The homepage `public/index.html` is a self-contained file with inline styles; every other page links to the **shared bundle** in `public/assets/`:

- `site.css` / `site.js` — shared nav, layout, page chrome for non-homepage pages
- `chatbot.css` / `chatbot.js` — floating chat widget, auto-injects on `DOMContentLoaded`

Pages declare context to the chatbot via a `<meta name="page-context" content="type:slug|Display Name"/>` tag (e.g. `service:air-conditioning|Air Conditioning`, `city:murrieta|Murrieta`). The `/api/chat` handler accepts this and sanitizes it (whitelist of types, slug regex, length caps) before injecting it into the system prompt — **never trust the type/slug/name without re-validating** when changing the chat handler.

`sitemap.xml` and `robots.txt` are hand-maintained at the public root.

### Blog

Removed on 2026-12-04 (duplicate AI posts from the old n8n pipeline). `vercel.json` 301-redirects `/blog` and `/blog/*` to `/`. A rebuild that posts real job photos and facts from inside the app (not n8n) is planned; when it returns, remove those redirects.

### Analytics

`public/assets/analytics.js` is loaded on every page. GA4 ID `G-DDQK4ZZJT0`; it only runs on the live hosts listed in `LIVE_HOSTS` (previews and localhost send nothing). Events: `call_click` (with which button), `photo_click`, `email_click`, `generate_lead` (quote / photo_video / chat).

### Facts that must stay true

- License: CSLB #1031139 (C-20). Shown in every footer, the homepage trust row and the homepage `HVACBusiness` schema.
- Experience: say "23 years of HVAC experience" (23 years in the trade). Don't claim the business has served a given city for that long, or a founding year, until Steve confirms one.
- Never promise same-day service or a response time; emergency service is "with exceptions". Free estimates are for new equipment only. Hours: Mon–Fri 8–6, Sat 8–3, Sun closed. Not offered: refrigeration, water heaters, energy audits.
- Schema: one `HVACBusiness` entity (`/#business`) on the homepage. Other pages use `Service` blocks whose `provider` is `{"@id": ".../#business"}`; don't add per-page business entities or ratings.

### Serverless functions (`api/`)

All functions are Vercel Node functions, `"type": "module"` (ESM), Node 22.

- **`chat.js`** — Floating chatbot. Loads `public/data/knowledge-base.json` once per cold start (Vercel's File Trace bundles the JSON automatically because of the static `fs.readFileSync` call from `process.cwd()` — don't make that path dynamic). Builds the system prompt from KB + live Pacific Time context + sanitized page context. Calls Claude Haiku (`claude-haiku-4-5-20251001`). Parses a trailing `[LEAD_CAPTURED:NAME=…|PHONE=…|TOPIC=…]` tag out of model output to detect captured leads. A captured lead is emailed to Steve via Resend (`[CHAT]` subject, with the chat transcript), logged to Vercel as a backup, and counted in the `leads` table; a failed send never breaks the chat. The cleaned reply is returned to the browser. The lead capture protocol is defined in the system prompt — change it in lockstep with `extractLead()`.
- **`quote.js`** — `/quote` form handler. Validates fields, applies a honeypot, renders an HTML email via `escapeHtml`, sends via Resend, then adds a details-free row to the `leads` table (`_leads.js`). On Resend failure, **still returns 200** so the customer sees success — the lead is logged for manual recovery.
- **`diagnose.js`** — `/diagnose` upload flow. Accepts up to 3 photos (base64 in body) or 1 video (uploaded by the browser straight to Cloudflare R2 via a presigned URL from `get-upload-url.js`, referenced by key; stored in the DB as `r2:<key>`). Also accepts an optional label (nameplate) photo, read into `equipment_label` for Steve's email only. The video upload starts in the background when the customer picks it, and the lead is sent without waiting for it to finish (`videoUploadComplete:false` adds a note to the email); 3 still frames are always stored in Supabase so Steve sees something even if the video never lands. Uses Claude Sonnet (`claude-sonnet-4-6`) vision with a strict JSON schema; the system prompt enforces hedged-language voice rules and explicitly suppresses email + DB writes for `inappropriate_content` status (deletes uploaded files on detection). Persists to `diagnose_submissions` table in Supabase.
- **`get-upload-url.js`** — Issues a 15-minute presigned R2 `PUT` URL so the browser uploads videos directly to Cloudflare, bypassing Vercel's 4.5 MB function body limit. R2 was chosen over Cloudflare Stream on purpose: Stream sends account-wide webhooks (they'd hit SocialMob's handler, which shares the account); R2 sends no notifications at all.
- **`work.js`** — public side of the hub's Our Work queue. Approved rows in `hub_web_jobs` become `/our-work/<slug>/` pages (vercel.json rewrite; built per request, cached ~1 min, menu/footer read from `public/our-work/furnace-install-menifee-95/index.html`, so keep that file), `/sitemap-work.xml`, and `?list=1` JSON that `public/assets/our-work-feed.js` uses to add cards to `/our-work/` and a "Recent Jobs in <City>" section to city/neighborhood pages. Canonicals use `SITE_ORIGIN` (set it to the real domain on switch day).
- **`_jobs.js`** — jobs SocialMob sends for the Our Work queue: `{type:"job", action:"upsert"|"remove", job}` pushed to `socialmob.js` (same signature as messages) or fetched by `hub-sync.js` from SocialMob's `/api/website/jobs`. Spec: `Github Clones/socialmob-website-jobs-handoff.md`. Upserts `hub_web_jobs` on `external_id`, only while the row is still `waiting` (the hub's edits win after that). Every photo is copied into the public Supabase bucket `our-work` with `sharp` at 1600 px and 640 px WebP, upright, metadata (GPS) stripped, because SocialMob deletes its full-size copies; `smallPhoto()` maps a 1600 link to its 640 copy. City and service are checked against `CITIES` (the 21 city pages, 10 main first) and `SERVICES` (knowledge-base ids).
- **`_leads.js`** — `recordLead()`: one row per lead (quote, photo_video, chat) in the Supabase `leads` table, created by `db/leads.sql`. Stores source, page, ZIP, service and urgency only: **never names, phones, emails or photos** (the /diagnose page promises deletion after 7 days). Never throws, gives up after 3 s, quietly skips if the table is missing.
- **`_r2.js`** — shared R2 helpers (presign PUT/GET, delete) using `aws4fetch`. Underscore prefix = not a route.
- **`cleanup-old-submissions.js`** — Vercel cron (`vercel.json` schedules `0 * * * *` hourly). Deletes `diagnose_submissions` rows older than 7 days plus their storage objects, then sweeps whole day-folders (`YYYY-MM-DD/`) older than the cutoff to catch orphaned uploads (e.g. a video uploaded but never submitted). Auth: requires `Authorization: Bearer ${CRON_SECRET}`; rejects everything else, so external callers can't trigger it.

### Knowledge base (`public/data/knowledge-base.json`)

Single source of truth for the chatbot — business info, hours, services, FAQs, troubleshooting tips, seasonal advice. Loaded by `chat.js` at cold start and stitched into the system prompt. **Editing this file requires no code changes** — push and Vercel rebuilds. Keys are referenced by `buildSystemPrompt()` and `buildPageContextBlock()` in `chat.js`; if you rename a key, update the handler.

## Things to watch out for

- **Service-area business framing.** Steve has no storefront. Chat system prompt explicitly forbids giving out a physical address or inviting visits — preserve that if you touch the prompt.
- **Lead-capture tag is parsed by regex.** The `[LEAD_CAPTURED:...]` tag must remain the *last* thing in model output, and the regex in `extractLead()` is anchored to end-of-string. Any prompt change that lets the model add trailing text will break lead detection.
- **Resilience on failure.** `quote.js` and `diagnose.js` deliberately return 200 to the user even when downstream sends fail, so the customer-facing flow never breaks. Failures are logged; don't change this to leak errors to the customer without a deliberate decision.
- **Vercel function body limit.** 4.5 MB. Videos must go through `get-upload-url.js` → Cloudflare R2. Photos under that limit are OK as base64.
- **Phone number `(951) 634-3233` is hardcoded** as a fallback in chat error responses. If the business phone changes, grep for it across `api/` and `public/`.
- **The chatbot widget doesn't currently forward `page-context` to `/api/chat`** — the meta tag is set on every non-homepage page and the API accepts a `pageContext` parameter, but `public/assets/chatbot.js` only sends `{ messages }`. This is a logged bug; see "Known issues" below.

## Planned: Steve's analytics dashboard

Goal: one login-protected page where Steve sees where his business comes from, instead of logging into several sites. A nightly Vercel cron pulls GA4 (Data API, service account as Viewer on property G-DDQK4ZZJT0) and Google Business Profile (Performance API: calls, direction requests, website clicks, search terms; reviews, which also replaces the hard-coded "612" review count) into Supabase, next to the `leads` table. Not built yet. Needs manager access to Steve's GBP and the GBP API access HENDO already has on one of his Google Cloud projects (possibly Henderson Family Realty's).

## Known issues to revisit

- **chatbot.js page-context wiring gap.** Frontend sets the `<meta name="page-context">` tag on every non-homepage page, and `api/chat.js` is fully wired to accept and sanitize it, but `public/assets/chatbot.js` doesn't read the meta tag or include `pageContext` in the POST body. Result: per-page context never reaches the model. Fix is small (read the meta tag in the chatbot init, include it in fetch body) but should be its own commit with localhost:3000 verification before pushing.
