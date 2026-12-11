// /api/_ga.js — Google Analytics 4 numbers for the hub's "Website visitors" box
// (not a route: underscore prefix). Read-only.
//
// Uses its own refresh token (GA_REFRESH_TOKEN, scope analytics.readonly) made in
// the OAuth Playground with the same client as _gbp.js, so the Business Profile
// token is never touched. Needs the Google Analytics Data API turned on in that
// Google Cloud project, and the signed-in Google account able to see the property.
//
// Env: GA_PROPERTY_ID (the number in GA Admin → Property details, not G-…),
//      GA_REFRESH_TOKEN, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET.

let cached = null; // { token, expires }

export const gaReady = () => Boolean(process.env.GA_PROPERTY_ID && process.env.GA_REFRESH_TOKEN);

async function token() {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID || '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      refresh_token: process.env.GA_REFRESH_TOKEN || '',
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error(`GA token refresh failed (${res.status}): ${data.error || ''}`.trim());
  cached = { token: data.access_token, expires: Date.now() + (data.expires_in || 3600) * 1000 };
  return cached.token;
}

async function runReport(body) {
  const id = String(process.env.GA_PROPERTY_ID).replace(/\D/g, '');
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${id}:runReport`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`GA ${res.status}: ${j?.error?.message || 'request failed'}`);
  return j;
}

// Plain names for the box's "Top page" line.
const NAMES = {
  '/': 'Home page', '/quote/': 'Quote form', '/diagnose/': 'Photo/video form', '/about/': 'About',
  '/reviews/': 'Reviews', '/our-work/': 'Our Work', '/services/': 'Services', '/service-area/': 'Service area',
  '/contact/': 'Contact', '/rebates/': 'Rebates', '/refrigerant-guide/': 'Refrigerant guide',
};
export function pageName(path) {
  const p = String(path || '/').split('?')[0].replace(/\/?$/, '/');
  if (NAMES[p]) return NAMES[p];
  const last = p.split('/').filter(Boolean).pop() || '';
  const words = last.replace(/-/g, ' ').replace(/\bac\b/gi, 'AC').replace(/\bhvac\b/gi, 'HVAC');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Visitors over the last 7 full days, the 7 before that, and the most-viewed page.
export async function getWebsiteSummary() {
  const [totals, pages] = await Promise.all([
    runReport({
      dateRanges: [{ startDate: '7daysAgo', endDate: 'yesterday' }, { startDate: '14daysAgo', endDate: '8daysAgo' }],
      metrics: [{ name: 'activeUsers' }],
    }),
    runReport({
      dateRanges: [{ startDate: '7daysAgo', endDate: 'yesterday' }],
      dimensions: [{ name: 'pagePath' }],
      metrics: [{ name: 'screenPageViews' }],
      dimensionFilter: { notExpression: { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'BEGINS_WITH', value: '/hub' } } } },
      orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
      limit: 1,
    }),
  ]);
  // With two date ranges GA adds a dateRange dimension: date_range_0 = newest.
  const byRange = {};
  for (const r of totals.rows || []) byRange[r.dimensionValues?.[0]?.value || 'date_range_0'] = Number(r.metricValues[0].value) || 0;
  const top = pages.rows?.[0];
  return {
    visitors7: byRange.date_range_0 ?? 0,
    visitorsPrev7: byRange.date_range_1 ?? 0,
    topPage: top ? pageName(top.dimensionValues[0].value) : null,
    at: new Date().toISOString(),
  };
}
