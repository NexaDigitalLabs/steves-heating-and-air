// /api/gbp-test.js — TEMPORARY connection check for the Google Business Profile API.
// Runs only on preview deploys (behind Vercel login); returns 404 everywhere else.
// Shows numbers and short review snippets only — never keys or tokens.
// Delete once the nightly sync is built.

import {
  locationId, getLocation, findAccountForLocation, getReviewsPage, getDailyTotals, getSearchKeywords,
} from './_gbp.js';

async function step(fn) {
  try { return { ok: true, ...(await fn()) }; } catch (e) { return { ok: false, error: e.message }; }
}

export default async function handler(req, res) {
  if (process.env.VERCEL_ENV !== 'preview') return res.status(404).end();

  const out = {
    env: {
      GOOGLE_CLIENT_ID: Boolean(process.env.GOOGLE_CLIENT_ID),
      GOOGLE_CLIENT_SECRET: Boolean(process.env.GOOGLE_CLIENT_SECRET),
      GOOGLE_REFRESH_TOKEN: Boolean(process.env.GOOGLE_REFRESH_TOKEN),
      GBP_LOCATION_ID: locationId() || null,
    },
  };

  out.location = await step(async () => {
    const l = await getLocation();
    return {
      title: l.title,
      placeId: l.metadata?.placeId,
      mapsUri: l.metadata?.mapsUri,
      newReviewUri: l.metadata?.newReviewUri,
    };
  });

  const acct = await findAccountForLocation().catch((e) => ({ accountId: null, error: e.message }));
  out.account = acct;

  if (acct.accountId) {
    out.reviews = await step(async () => {
      const page = await getReviewsPage(acct.accountId, '', 5);
      return {
        totalReviewCount: page.totalReviewCount,
        averageRating: page.averageRating,
        newest: (page.reviews || []).map((r) => ({
          stars: r.starRating,
          date: (r.createTime || '').slice(0, 10),
          name: r.reviewer?.displayName,
          text: (r.comment || '').slice(0, 120),
          replied: Boolean(r.reviewReply),
        })),
      };
    });
  }

  out.performance30d = await step(() => getDailyTotals(30));

  const lastMonth = new Date();
  lastMonth.setUTCDate(1);
  lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1);
  out.searchTerms = await step(async () => {
    const terms = await getSearchKeywords(lastMonth.getUTCFullYear(), lastMonth.getUTCMonth() + 1);
    return { month: lastMonth.toISOString().slice(0, 7), top: terms.slice(0, 15), total: terms.length };
  });

  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json(out);
}
