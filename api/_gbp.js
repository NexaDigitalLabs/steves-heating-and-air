// /api/_gbp.js — Google Business Profile helpers (not a route: underscore prefix).
// Reads Steve's own profile with HENDO's manager account, via a refresh token
// made once in the OAuth Playground (project g-docs-473406, client "Steve's site").
//
// Env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, GBP_LOCATION_ID.
// Read-only use: nothing here writes to the profile.

const LOCATION_ID = process.env.GBP_LOCATION_ID;

let cachedToken = null; // { token, expires }

export async function getAccessToken() {
  if (cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.token;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID || '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET || '',
      refresh_token: process.env.GOOGLE_REFRESH_TOKEN || '',
      grant_type: 'refresh_token',
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(`token refresh failed (${res.status}): ${data.error || ''} ${data.error_description || ''}`.trim());
  }
  cachedToken = { token: data.access_token, expires: Date.now() + (data.expires_in || 3600) * 1000 };
  return cachedToken.token;
}

export async function gget(url) {
  const token = await getAccessToken();
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  if (!res.ok) {
    const msg = body?.error?.message || String(text).slice(0, 300);
    const err = new Error(`${res.status} ${msg}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

export function locationId() {
  return LOCATION_ID;
}

// Profile basics: name, Maps link, review link, Place ID.
export function getLocation() {
  return gget(
    `https://mybusinessbusinessinformation.googleapis.com/v1/locations/${LOCATION_ID}` +
      `?readMask=name,title,metadata`
  );
}

// The reviews API (v4) needs the account that holds the location.
// Try each account this login can see until one answers for our location.
export async function findAccountForLocation() {
  const { accounts = [] } = await gget('https://mybusinessaccountmanagement.googleapis.com/v1/accounts');
  const tried = [];
  for (const acct of accounts) {
    const id = acct.name.split('/')[1];
    try {
      await gget(`https://mybusiness.googleapis.com/v4/accounts/${id}/locations/${LOCATION_ID}/reviews?pageSize=1`);
      return { accountId: id, accountType: acct.type, tried };
    } catch (e) {
      tried.push({ type: acct.type, error: e.message.slice(0, 120) });
    }
  }
  return { accountId: null, tried, accountCount: accounts.length };
}

// One page of reviews (newest first) plus Google's own totals.
export function getReviewsPage(accountId, pageToken = '', pageSize = 50) {
  const qs = new URLSearchParams({ pageSize: String(pageSize), orderBy: 'updateTime desc' });
  if (pageToken) qs.set('pageToken', pageToken);
  return gget(`https://mybusiness.googleapis.com/v4/accounts/${accountId}/locations/${LOCATION_ID}/reviews?${qs}`);
}

const DAILY_METRICS = [
  'CALL_CLICKS',
  'WEBSITE_CLICKS',
  'BUSINESS_DIRECTION_REQUESTS',
  'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
  'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH',
  'BUSINESS_IMPRESSIONS_MOBILE_MAPS',
  'BUSINESS_IMPRESSIONS_DESKTOP_MAPS',
];

function dateParts(prefix, d) {
  return {
    [`${prefix}.year`]: String(d.getUTCFullYear()),
    [`${prefix}.month`]: String(d.getUTCMonth() + 1),
    [`${prefix}.day`]: String(d.getUTCDate()),
  };
}

// Totals per metric over the last `days` days (Google's data lags ~3 days).
export async function getDailyTotals(days = 30) {
  const end = new Date(Date.now() - 3 * 86400_000);
  const start = new Date(end.getTime() - (days - 1) * 86400_000);
  const qs = new URLSearchParams({
    ...dateParts('dailyRange.start_date', start),
    ...dateParts('dailyRange.end_date', end),
  });
  for (const m of DAILY_METRICS) qs.append('dailyMetrics', m);
  const data = await gget(
    `https://businessprofileperformance.googleapis.com/v1/locations/${LOCATION_ID}:fetchMultiDailyMetricsTimeSeries?${qs}`
  );
  const totals = {};
  for (const series of data.multiDailyMetricTimeSeries || []) {
    for (const s of series.dailyMetricTimeSeries || []) {
      const sum = (s.timeSeries?.datedValues || []).reduce((n, v) => n + Number(v.value || 0), 0);
      totals[s.dailyMetric] = (totals[s.dailyMetric] || 0) + sum;
    }
  }
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10), totals };
}

// Search terms people used to find the profile, for one past month.
export async function getSearchKeywords(year, month) {
  const qs = new URLSearchParams({
    'monthlyRange.start_month.year': String(year),
    'monthlyRange.start_month.month': String(month),
    'monthlyRange.end_month.year': String(year),
    'monthlyRange.end_month.month': String(month),
  });
  const data = await gget(
    `https://businessprofileperformance.googleapis.com/v1/locations/${LOCATION_ID}/searchkeywords/impressions/monthly?${qs}`
  );
  return (data.searchKeywordsCounts || []).map((k) => ({
    term: k.searchKeyword,
    count: k.insightsValue?.value != null ? Number(k.insightsValue.value) : `under ${k.insightsValue?.threshold}`,
  }));
}

// One value per day per metric over the last `days` days, for saving
// (api/hub-sync.js). Google's data lags ~3 days; recent days may still change.
export async function getDailySeries(days = 40) {
  const end = new Date(Date.now() - 86400_000);
  const start = new Date(end.getTime() - (days - 1) * 86400_000);
  const qs = new URLSearchParams({
    ...dateParts('dailyRange.start_date', start),
    ...dateParts('dailyRange.end_date', end),
  });
  for (const m of DAILY_METRICS) qs.append('dailyMetrics', m);
  const data = await gget(
    `https://businessprofileperformance.googleapis.com/v1/locations/${LOCATION_ID}:fetchMultiDailyMetricsTimeSeries?${qs}`
  );
  const rows = [];
  for (const series of data.multiDailyMetricTimeSeries || []) {
    for (const s of series.dailyMetricTimeSeries || []) {
      for (const v of s.timeSeries?.datedValues || []) {
        const d = v.date;
        if (!d?.year) continue;
        const day = `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
        rows.push({ day, metric: s.dailyMetric, value: Number(v.value || 0) });
      }
    }
  }
  return rows;
}
