// /api/work.js — the public side of the Our Work queue (hub Website tab).
// A job Steve or Mandy approves in the hub goes live here within about a minute;
// nothing is committed to the repo and nothing needs a rebuild.
//
//   /our-work/<slug>/    → ?slug=<slug>   full job page (vercel.json rewrite; the
//                                          two older static job pages are files
//                                          and are served before this rewrite)
//   /sitemap-work.xml    → ?sitemap=1     approved job pages, for search engines
//   ?list=1[&city=Name]                   approved jobs as JSON, read by
//                                          /assets/our-work-feed.js on the Our
//                                          Work page and the city pages
//
// The page's menu and footer are taken from an existing Our Work page at run
// time, so job pages always match the rest of the site. Everything from the
// database goes through esc(); photo and video links must be https.

import fs from 'node:fs';
import path from 'node:path';
import { db, siteOrigin } from './_hub.js';
import { smallPhoto } from './_jobs.js';

const CITY_PAGES = new Set([
  'aguanga', 'anza', 'canyon-lake', 'corona', 'fallbrook', 'french-valley', 'hemet', 'homeland', 'lake-elsinore',
  'menifee', 'moreno-valley', 'murrieta', 'perris', 'rainbow', 'riverside', 'romoland', 'san-bernardino', 'sun-city',
  'temecula', 'wildomar', 'winchester',
]);
const FIELDS = 'id, slug, service, city, title, write_up, photos, video_url, cover_index, taken_at, published_at, updated_at';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const httpsUrl = (u) => { try { const x = new URL(String(u)); return x.protocol === 'https:' ? x.href : null; } catch { return null; } };
const photosOf = (j) => (Array.isArray(j.photos) ? j.photos.map(httpsUrl).filter(Boolean) : []);
const coverOf = (j) => { const p = photosOf(j); return p[j.cover_index] || p[0] || null; };
const citySlug = (c) => String(c || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const longDate = (iso) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: 'long', day: 'numeric' });
const isoDate = (iso) => new Date(iso).toISOString().slice(0, 10);
const jobDate = (j) => j.taken_at || j.published_at || j.updated_at;
const excerpt = (j, n = 155) => {
  const t = String(j.write_up || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : t;
};

// Menu + footer from a real Our Work page (static path, so Vercel bundles it).
let chrome = null;
function siteChrome() {
  if (chrome) return chrome;
  const html = fs.readFileSync(path.join(process.cwd(), 'public', 'our-work', 'furnace-install-menifee-95', 'index.html'), 'utf8');
  const bodyAt = html.indexOf('<body>');
  const crumbAt = html.indexOf('<nav class="breadcrumb"');
  const footAt = html.indexOf('<footer>');
  if (bodyAt < 0 || crumbAt < 0 || footAt < 0) throw new Error('Our Work template page changed shape');
  chrome = { top: html.slice(bodyAt, crumbAt), bottom: html.slice(footAt) };
  return chrome;
}

const ctaBand = `<div class="cband"><div class="cband-in">
  <h2 class="fi">Need Something Like This Done?</h2>
  <p class="fi">Call us — we&rsquo;ll come out, take a look, and tell you straight whether you need service.</p>
  <div class="cband-btns fi">
    <a href="tel:9516343233" class="btn btn-red btn-lg">📞 Call Steve</a>
    <a href="/quote/" class="btn btn-outline-w btn-lg">Request Online Quote</a>
  </div>
</div></div>`;

function head({ title, description, url, image, ld, robots = 'index, follow, max-image-preview:large' }) {
  const full = `${title} | Steve's Air Conditioning &amp; Heating`;
  return `<!DOCTYPE html>
<html lang="en"><head>
  <meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>${full}</title>
  <meta name="description" content="${description}"/>
  <meta name="theme-color" content="#0B1D3A"/>
  <meta name="page-context" content="page:our-work|Our Work"/>
  <link rel="icon" href="/images/favicon.png" type="image/png"/>
  <meta property="og:title" content="${full}"/>
  <meta property="og:description" content="${description}"/>
  <meta property="og:type" content="article"/>
  ${image ? `<meta property="og:image" content="${esc(image)}"/>` : ''}
  ${url ? `<meta property="og:url" content="${url}"/><link rel="canonical" href="${url}"/>` : ''}
  <meta name="robots" content="${robots}"/>
  <link rel="preconnect" href="https://fonts.googleapis.com"/><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin/>
  <link href="https://fonts.googleapis.com/css2?family=Anton&family=Bebas+Neue&family=Oswald:wght@500;600;700&family=Rajdhani:wght@500;600;700&family=Inter:wght@300;400;500;600&display=swap" rel="stylesheet"/>
  <link rel="stylesheet" href="/assets/site.css"/>
  <link rel="stylesheet" href="/assets/chatbot.css"/>
  ${ld ? `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>` : ''}
  <script src="/assets/analytics.js" defer></script>
  <script src="/assets/reviews-live.js" defer></script>
  <style>
    .ow-post-body{max-width:760px;margin:28px auto 0;font-size:17px;line-height:1.7}
    .ow-post-body p{margin:0 0 16px}
    .ow-tags{display:flex;flex-wrap:wrap;gap:8px;margin:20px 0 0}
    .ow-tags a,.ow-tags span{font-size:14px;padding:6px 12px;border-radius:999px;border:1px solid rgba(255,255,255,.18);text-decoration:none;color:inherit}
    .ow-gallery{max-width:760px;margin:24px auto 40px;display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
    .ow-gallery img,.ow-gallery video{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:10px;display:block}
  </style>
</head>`;
}

function crumbs(cur) {
  return `<nav class="breadcrumb" aria-label="Breadcrumb">
  <div class="breadcrumb-in">
    <a href="/">Home</a><span class="crumb-sep">›</span>
    <a href="/our-work/">Our Work</a><span class="crumb-sep">›</span>
    <span class="crumb-cur">${cur}</span>
  </div>
</nav>`;
}

function jobPage(j) {
  const origin = siteOrigin();
  const url = `${origin}/our-work/${j.slug}/`;
  const title = esc(j.title);
  const desc = esc(excerpt(j) || `${j.service || 'HVAC'} job in ${j.city || 'Southwest Riverside County'} by Steve's Air Conditioning & Heating.`);
  const photos = photosOf(j);
  const cover = coverOf(j);
  const rest = photos.filter((p) => p !== cover);
  const video = httpsUrl(j.video_url);
  const when = jobDate(j);
  const cs = citySlug(j.city);
  const ld = {
    '@context': 'https://schema.org', '@type': 'Article', headline: j.title, image: photos.slice(0, 6),
    datePublished: isoDate(j.published_at || when), dateModified: isoDate(j.updated_at || when),
    author: { '@type': 'Organization', name: "Steve's Air Conditioning & Heating" },
    publisher: { '@id': `${origin}/#business` }, mainEntityOfPage: url,
  };
  const paras = String(j.write_up || '').split(/\n\s*\n|\n/).map((p) => p.trim()).filter(Boolean);
  const { top, bottom } = siteChrome();
  return head({ title, description: desc, url, image: cover, ld }) + top + crumbs(title) + `<article class="ow-post">
  <header class="ow-post-hd container">
    <div class="ow-post-meta">${j.service ? esc(j.service) + ' · ' : ''}${j.city ? esc(j.city) + ' · ' : ''}<time datetime="${isoDate(when)}">${longDate(when)}</time></div>
    <h1 class="ow-post-title">${title}</h1>
  </header>
  ${cover ? `<div class="ow-post-hero container"><img src="${esc(cover)}" alt="${title}" style="display:block;width:100%;max-width:760px;max-height:560px;height:auto;object-fit:contain;margin:0 auto;border-radius:12px;"/></div>` : ''}
  <div class="container"><div class="ow-post-body">
    ${paras.map((p) => `<p>${esc(p)}</p>`).join('\n    ')}
    <div class="ow-tags">${j.service ? `<span>${esc(j.service)}</span>` : ''}${j.city ? (CITY_PAGES.has(cs) ? `<a href="/${cs}/">More about HVAC service in ${esc(j.city)} →</a>` : `<span>${esc(j.city)}</span>`) : ''}</div>
  </div>
  ${rest.length || video ? `<div class="ow-gallery">${rest.map((p, i) => `<a href="${esc(p)}" target="_blank" rel="noopener"><img src="${esc(smallPhoto(p))}" alt="${title}, photo ${i + 2}" loading="lazy"/></a>`).join('')}${video ? `<video src="${esc(video)}" controls preload="metadata" playsinline></video>` : ''}</div>` : ''}
  </div>
</article>` + ctaBand + bottom;
}

function notFound() {
  const { top, bottom } = siteChrome();
  return head({ title: 'Job not found', description: "This job isn't on the site anymore.", robots: 'noindex' }) + top + crumbs('Not found') +
    `<article class="ow-post"><header class="ow-post-hd container"><h1 class="ow-post-title">That job isn't on the site anymore</h1>
    <p class="ow-post-lede"><a href="/our-work/">See all of Steve's recent work →</a></p></header></article>` + ctaBand + bottom;
}

async function getBySlug(slug) {
  const id = Number(String(slug).match(/-(\d+)$/)?.[1]);
  if (!id) return null;
  const { data } = await db().from('hub_web_jobs').select(FIELDS).eq('id', id).eq('status', 'approved').maybeSingle();
  return data || null;
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).end();
  const q = req.query || {};
  try {
    if (q.list) {
      let query = db().from('hub_web_jobs').select(FIELDS).eq('status', 'approved');
      if (q.city) query = query.ilike('city', String(q.city).slice(0, 60).replace(/[%_\\]/g, ''));
      const { data, error } = await query.order('published_at', { ascending: false, nullsFirst: false }).limit(q.city ? 6 : 60);
      res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
      if (error) return res.status(200).json({ jobs: [] }); // table not set up yet: show nothing
      return res.status(200).json({
        jobs: (data || []).filter((j) => j.slug).map((j) => ({
          url: `/our-work/${j.slug}/`, title: j.title, service: j.service, city: j.city,
          cover: smallPhoto(coverOf(j)), date: longDate(jobDate(j)), excerpt: excerpt(j, 140),
        })),
      });
    }

    if (q.sitemap) {
      const { data } = await db().from('hub_web_jobs').select('slug, updated_at').eq('status', 'approved').limit(5000);
      const origin = siteOrigin();
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, s-maxage=600, stale-while-revalidate=3600');
      return res.status(200).send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${(data || []).filter((j) => j.slug).map((j) => `  <url><loc>${esc(`${origin}/our-work/${j.slug}/`)}</loc><lastmod>${isoDate(j.updated_at)}</lastmod></url>`).join('\n')}
</urlset>`);
    }

    const slug = String(q.slug || '').toLowerCase();
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (!/^[a-z0-9-]{1,120}$/.test(slug)) return res.status(404).send(notFound());
    const job = await getBySlug(slug).catch(() => null);
    if (!job) {
      res.setHeader('Cache-Control', 'public, s-maxage=60');
      return res.status(404).send(notFound());
    }
    // Old or mistyped slug for a real job: send people (and Google) to the right one.
    if (job.slug !== slug) return res.redirect(301, `/our-work/${job.slug}/`);
    res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
    return res.status(200).send(jobPage(job));
  } catch (err) {
    console.error('[work]', err?.message || err);
    return res.status(500).send('Something went wrong.');
  }
}
