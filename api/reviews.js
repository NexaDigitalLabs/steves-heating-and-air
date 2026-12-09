// /api/reviews.js — live Google review count + newest reviews for the site.
// Read by public/assets/reviews-live.js on every page. Vercel's edge keeps the
// answer for 6 hours (and serves the old one for a day while it refreshes), so
// Google is asked only a few times a day no matter how many visitors there are.
// If Google fails, the pages simply keep the number written in their HTML.

import { getLocation, getReviewsPage } from './_gbp.js';

// HENDO's manager account, which holds Steve's location for the reviews API.
// Found by api/_gbp.js findAccountForLocation() on 2026-12-09.
const ACCOUNT_ID = process.env.GBP_ACCOUNT_ID || '112884074543921232687';
const SHOW = 12;

const STARS = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

// "Bob Mcdonald" -> "Bob M." (Google shows full names; we keep it lighter.)
function shortName(full = '') {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Google reviewer';
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

// Google adds "(Translated by Google) … (Original) …" to translated reviews.
function cleanText(comment = '') {
  let t = comment;
  const tr = t.indexOf('(Translated by Google)');
  if (tr !== -1) {
    t = t.slice(tr + '(Translated by Google)'.length);
    const orig = t.indexOf('(Original)');
    if (orig !== -1) t = t.slice(0, orig);
  }
  return t.replace(/\s+/g, ' ').trim();
}

export default async function handler(req, res) {
  try {
    const [page, loc] = await Promise.all([
      getReviewsPage(ACCOUNT_ID, '', 50),
      getLocation().catch(() => null),
    ]);

    const reviews = (page.reviews || [])
      .filter((r) => STARS[r.starRating] === 5)
      .map((r) => ({
        name: shortName(r.reviewer?.displayName),
        stars: 5,
        date: r.createTime || '',
        text: cleanText(r.comment),
      }))
      .filter((r) => r.text.length >= 40)
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, SHOW);

    res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=86400');
    return res.status(200).json({
      count: Number(page.totalReviewCount) || null,
      rating: Number(page.averageRating) || null,
      mapsUri: loc?.metadata?.mapsUri || null,
      reviewUri: 'https://search.google.com/local/writereview?placeid=ChIJBx39ybWM3KgRjI2qtZ46zjo',
      reviews,
      updated: new Date().toISOString(),
    });
  } catch (e) {
    console.error('[reviews] Google fetch failed:', e.message);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: 'unavailable' });
  }
}
