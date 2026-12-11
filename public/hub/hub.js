// Steve's lead hub (/hub/). Talks to /api/hub. Every customer-written value is
// escaped with esc() before it goes into the page.
(function () {
  'use strict';

  // ── helpers ───────────────────────────────────────────────────────────────
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CHECK = '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>';
  const STYLE = {
    facebook: ['#DBEAFE', '#1E40AF'], instagram: ['#FCE7F3', '#9D174D'], quote: ['#D1FAE5', '#065F46'],
    photo_video: ['#FEE2E2', '#991B1B'], chat: ['#EDE9FE', '#5B21B6'], hcp: ['#FFEDD5', '#9A3412'], nextdoor: ['#DCFCE7', '#166534'],
  };
  const SOURCE_NAMES = { quote: 'Quote form', photo_video: 'Photo/Video', chat: 'Website chat' };
  const isMsg = (c) => c.channel === 'facebook' || c.channel === 'instagram';
  const TABS = [['overview', 'Overview'], ['leads', 'Leads'], ['numbers', 'Numbers'], ['alerts', 'Alerts']];

  async function api(a, opts = {}) {
    const q = opts.query ? '&' + new URLSearchParams(opts.query) : '';
    const r = await fetch('/api/hub?a=' + a + q, {
      method: opts.body ? 'POST' : 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
    if (r.status === 401) { location.replace('/hub/login/'); throw new Error('signed out'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong. Try again.');
    return j;
  }

  function ago(iso) {
    if (!iso) return '';
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min';
    if (s < 86400) return Math.floor(s / 3600) + ' hr';
    if (s < 7 * 86400) { const d = Math.floor(s / 86400); return d + (d === 1 ? ' day' : ' days'); }
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  const clock = (iso) => new Date(iso).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });

  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg; t.setAttribute('role', 'status');
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3200);
  }

  const who = (c) => c.customer_name || (c.customer_handle ? '@' + c.customer_handle : (isMsg(c) ? 'Customer' : 'Website lead'));
  const verb = (c) => (isMsg(c) ? 'Replied' : 'Called');

  // ── state ─────────────────────────────────────────────────────────────────
  const qs = new URLSearchParams(location.search);
  const S = {
    tab: TABS.some((t) => t[0] === qs.get('tab')) ? qs.get('tab') : 'overview',
    filter: 'waiting',
    feed: null, website: null, prefs: null,
    open: null, thread: null, sending: false,
  };

  // ── tabs ──────────────────────────────────────────────────────────────────
  function renderTabs() {
    const waiting = S.feed ? S.feed.stats.waiting : 0;
    const html = TABS.map(([k, label]) =>
      `<button type="button" data-tab="${k}" class="${S.tab === k ? 'on' : ''}" ${S.tab === k ? 'aria-current="page"' : ''}>${label}${k === 'leads' && waiting ? `<span class="dot">${waiting}</span>` : ''}</button>`).join('');
    $('topTabs').innerHTML = html;
    $('bottomTabs').innerHTML = html;
  }

  function card(c) {
    const [bg, fg] = STYLE[c.channel] || ['#E5E7EB', '#374151'];
    const label = (S.feed && S.feed.labels[c.channel]) || c.channel;
    const done = c.status === 'done';
    const action = isMsg(c) ? 'Reply' : (c.phone ? 'Call or text' : 'Open');
    return `<div class="card ${done ? 'done' : ''}">
      <div class="row"><span class="tag" style="background:${bg};color:${fg}">${esc(label)}</span><span class="when">${esc(ago(c.last_message_at))}</span></div>
      <div><div class="name">${esc(who(c))}${c.place ? ' · ' + esc(c.place) : ''}</div><div class="msg">${esc(c.summary || '')}</div></div>
      <div class="row">${done ? `<span class="donebadge">${CHECK}${verb(c)}${c.done_by ? ' · ' + esc(c.done_by) : ''}</span>` : ''}
        <button class="btn" type="button" data-open="${c.id}">${action}</button></div>
    </div>`;
  }

  function greeting() {
    const h = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Los_Angeles' }).format(new Date()));
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  }

  function renderOverview() {
    const f = S.feed;
    const waiting = f.conversations.filter((c) => c.status === 'new');
    return `<h1>${greeting()}, ${esc(f.me.name)}</h1>
      <div class="stats">
        <div class="stat"><small>New leads this week</small><b>${f.stats.newThisWeek}</b></div>
        <div class="stat"><small>Waiting for an answer</small><b>${f.stats.waiting}</b></div>
        <div class="stat"><small>Calls from Google</small><b>${f.stats.googleCallsKnown ? f.stats.googleCalls28 : '–'}</b><em>last 4 weeks</em></div>
      </div>
      <h2>Needs an answer</h2>
      <div class="list">${waiting.length ? waiting.slice(0, 25).map(card).join('') : '<div class="empty">All caught up. New messages and website leads show up here.</div>'}</div>`;
  }

  const FILTERS = [
    ['waiting', 'Waiting', (c) => c.status === 'new'],
    ['all', 'All', () => true],
    ['messages', 'Facebook & Instagram', isMsg],
    ['website', 'Website', (c) => ['quote', 'photo_video', 'chat'].includes(c.channel)],
    ['done', 'Done', (c) => c.status === 'done'],
  ];
  function renderLeads() {
    const f = FILTERS.find((x) => x[0] === S.filter) || FILTERS[0];
    const list = S.feed.conversations.filter(f[2]);
    return `<h1>Leads</h1>
      <div class="chips" role="group" aria-label="Show">${FILTERS.map(([k, l]) => `<button type="button" class="chip ${S.filter === k ? 'on' : ''}" data-filter="${k}" aria-pressed="${S.filter === k}">${l}</button>`).join('')}</div>
      <div class="list">${list.length ? list.map(card).join('') : '<div class="empty">Nothing here.</div>'}</div>`;
  }

  // ── numbers ───────────────────────────────────────────────────────────────
  function change(p) {
    if (!p.before) return '';
    const pct = Math.round(((p.now - p.before) / p.before) * 100);
    if (!pct) return '<em>same as the 4 weeks before</em>';
    return `<em class="${pct > 0 ? 'up' : 'down'}">${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs the 4 weeks before</em>`;
  }
  function bars(items, nameOf = (x) => x.name) {
    const max = Math.max(1, ...items.map((x) => x.n));
    return `<div class="bars">${items.map((x) => `<div class="bar"><span>${esc(nameOf(x))}</span><b>${x.n}</b><i><span style="width:${Math.round((x.n / max) * 100)}%"></span></i></div>`).join('')}</div>`;
  }
  function renderNumbers() {
    const w = S.website;
    if (!w) return '<h1>Numbers</h1><p class="muted">Loading…</p>';
    const g = w.google;
    const through = g.throughDay ? new Date(g.throughDay + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
    const googleHtml = g.hasData ? `
      <div class="stats">
        <div class="stat"><small>Calls</small><b>${g.calls.now}</b>${change(g.calls)}</div>
        <div class="stat"><small>Website visits</small><b>${g.websiteClicks.now}</b>${change(g.websiteClicks)}</div>
        <div class="stat"><small>Directions</small><b>${g.directions.now}</b>${change(g.directions)}</div>
        <div class="stat"><small>Times shown on Google</small><b>${g.views.now.toLocaleString()}</b>${change(g.views)}</div>
      </div>
      <p class="muted">Last 4 weeks. Google's numbers run about 3 days behind${through ? ' (counted through ' + esc(through) + ')' : ''}.</p>`
      : '<div class="empty">Google numbers appear after the first nightly update.</div>';
    const kw = w.keywords.list.length ? bars(w.keywords.list.map((k) => ({ name: k.term, n: k.count != null ? k.count : k.under })), (x) => x.name)
      : '<p class="muted">Search terms appear after the first nightly update.</p>';
    const month = w.keywords.month ? new Date(w.keywords.month + 'T12:00:00').toLocaleDateString('en-US', { month: 'long' }) : '';
    return `<h1>Numbers</h1>
      <h2>Google Business Profile</h2>
      ${w.reviews && w.reviews.count ? `<div class="box"><b>${w.reviews.rating ? w.reviews.rating.toFixed(1) + ' ★' : ''}</b> from <b>${w.reviews.count.toLocaleString()}</b> Google reviews</div>` : ''}
      ${googleHtml}
      <div class="box"><h3>What people searched to find Steve${month ? ' in ' + esc(month) : ''}</h3>${kw}</div>
      <h2>Website leads, last 30 days: ${w.siteLeads.total}</h2>
      ${w.siteLeads.total ? `<div class="box"><h3>How they reached out</h3>${bars(w.siteLeads.bySource, (x) => SOURCE_NAMES[x.name] || x.name)}</div>
      <div class="box"><h3>Page they were on</h3>${bars(w.siteLeads.byPage)}</div>` : ''}`;
  }

  // ── alerts ────────────────────────────────────────────────────────────────
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  let thisPhoneOn = null;

  async function checkThisPhone() {
    if (!pushSupported()) { thisPhoneOn = false; return; }
    const reg = await navigator.serviceWorker.getRegistration('/hub/');
    const sub = reg && (await reg.pushManager.getSubscription());
    thisPhoneOn = !!sub && Notification.permission === 'granted';
  }

  function renderAlerts() {
    const p = S.prefs;
    if (!p) return '<h1>Alerts</h1><p class="muted">Loading…</p>';
    let phone;
    if (!pushSupported()) {
      phone = isIOS() && !standalone()
        ? `<div class="hint"><b>On iPhone, alerts need the app on your home screen first.</b><br>Tap the Share button <span aria-hidden="true">⬆︎</span> in Safari, choose <b>Add to Home Screen</b>, then open <b>Steve's Leads</b> from your home screen and come back here.</div>`
        : `<div class="hint">This browser can't show alerts. Try Chrome or Safari, or the app on your phone's home screen.</div>`;
    } else if (Notification.permission === 'denied') {
      phone = `<div class="hint">Alerts are blocked for this app in your phone's settings. Turn notifications on for Steve's Leads in Settings, then come back.</div>`;
    } else if (thisPhoneOn) {
      phone = `<div class="ok">${CHECK} Alerts are on for this device.</div>
        <div class="row"><button class="btn" type="button" data-act="test">Send a test alert</button><button class="btn ghost" type="button" data-act="unsub">Turn off on this device</button></div>`;
    } else {
      phone = `<p class="muted" style="margin:0">Turn this on for each phone you want alerts on.</p>
        <div class="row"><button class="btn" type="button" data-act="sub">Turn on alerts on this device</button></div>`;
    }
    const rows = p.sources.map((s) => `<div class="switchrow"><span class="lbl">${esc(s.label)}</span>
      <label class="tog"><input type="checkbox" data-src="${esc(s.key)}" data-kind="push" ${s.push ? 'checked' : ''} aria-label="${esc(s.label)}: phone alert">Phone</label>
      <label class="tog"><input type="checkbox" data-src="${esc(s.key)}" data-kind="email" ${s.email ? 'checked' : ''} aria-label="${esc(s.label)}: email">Email</label></div>`).join('');
    return `<h1>Alerts</h1>
      <div class="box"><h3>This device</h3>${phone}</div>
      <div class="box"><h3>What you get alerts for</h3>
        <p class="muted" style="margin:0 0 6px">Already get alerts for something somewhere else? Switch it off here so you're not pinged twice. These switches are just for you, ${esc(S.feed ? S.feed.me.name : '')}. Emails go to ${esc(p.email)}.</p>
        ${rows}</div>
      <div class="row"><button class="btn ghost" type="button" data-act="logout">Sign out</button></div>`;
  }

  function b64ToBytes(b64) {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }
  async function subscribe() {
    if (!S.prefs.vapidPublicKey) { toast('Alerts aren’t set up on the server yet.'); return; }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { render(); return; }
    const reg = await navigator.serviceWorker.register('/hub/sw.js', { scope: '/hub/' });
    await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(S.prefs.vapidPublicKey) });
    await api('push-sub', { body: { subscription: sub.toJSON() } });
    thisPhoneOn = true;
    toast('Alerts are on for this device.');
    render();
  }
  async function unsubscribe() {
    const reg = await navigator.serviceWorker.getRegistration('/hub/');
    const sub = reg && (await reg.pushManager.getSubscription());
    if (sub) { await api('push-unsub', { body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe(); }
    thisPhoneOn = false;
    render();
  }

  // ── conversation panel ────────────────────────────────────────────────────
  function attachmentHtml(a) {
    if (!a || !a.url) return a && a.type ? `<small>[${esc(a.type)}]</small>` : '';
    if (a.type === 'image') return `<a href="${esc(a.url)}" target="_blank" rel="noopener"><img src="${esc(a.url)}" alt="Photo from the customer" loading="lazy"></a>`;
    return `<a href="${esc(a.url)}" target="_blank" rel="noopener">Open ${esc(a.type || 'attachment')}</a>`;
  }
  function appLink(c) {
    if (c.channel === 'instagram') return c.customer_handle ? 'https://ig.me/m/' + encodeURIComponent(c.customer_handle) : 'https://www.instagram.com/direct/inbox/';
    return 'https://business.facebook.com/latest/inbox/all';
  }

  function renderPanel() {
    const open = !!S.open;
    $('panel').hidden = !open;
    $('shade').hidden = !open || window.innerWidth < 900;
    if (!open) return;
    const t = S.thread;
    if (!t) { $('pName').textContent = 'Loading…'; $('pNote').textContent = ''; $('thread').innerHTML = ''; $('pFoot').innerHTML = ''; return; }
    const c = t.conversation;
    const label = (S.feed && S.feed.labels[c.channel]) || c.channel;
    $('pName').textContent = who(c) + (c.place ? ' · ' + c.place : '');
    $('pNote').textContent = label + ' · ' + ago(c.last_message_at) + (c.last_message_at && ago(c.last_message_at) !== 'just now' ? ' ago' : '');

    let top = '';
    if (!isMsg(c)) {
      const d = c.details || {};
      const facts = [['Phone', c.phone], ['Email', c.email], ['Area', c.place], ['How soon', d.urgency], ['Property', d.property], ['Best time', d.best_time], ['Sent', d.media === 'video' ? 'A video' : d.media === 'photos' ? 'Photos' : null], ['Page', d.page]]
        .filter((x) => x[1]);
      top = facts.length ? `<dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : '';
      if (c.channel === 'photo_video') top += '<p class="muted" style="margin:0">The photos or video are in the lead email Steve got.</p>';
    }
    $('thread').innerHTML = top + (t.messages.length
      ? t.messages.map((m) => `<div class="bub ${m.direction === 'out' ? 'out' : 'in'}">${esc(m.text || '')}${(m.attachments || []).map(attachmentHtml).join('')}<small>${m.direction === 'out' && m.sent_by ? esc(m.sent_by) + ' · ' : ''}${esc(clock(m.sent_at))}</small></div>`).join('')
      : (c.summary ? `<div class="bub in">${esc(c.summary)}</div>` : ''));
    $('thread').scrollTop = $('thread').scrollHeight;

    const done = c.status === 'done';
    const markBtn = `<button class="mark ${done ? 'is' : ''}" type="button" data-act="mark">${done ? CHECK + verb(c) + (c.done_by ? ' · ' + esc(c.done_by) : '') : (isMsg(c) ? 'Mark replied' : 'Mark called')}</button>`;
    let foot = '';
    if (isMsg(c)) {
      const openWin = c.can_reply_until && new Date(c.can_reply_until) > new Date();
      foot = openWin
        ? `<form class="reply" id="replyForm"><textarea id="replyText" rows="1" placeholder="Reply in ${esc(label)}" aria-label="Reply in ${esc(label)}" maxlength="1000"></textarea><button type="submit" ${S.sending ? 'disabled' : ''}>Send</button></form>
           <p class="muted" style="margin:0">Sends from Steve's ${esc(label)} as you. You can reply here until ${esc(clock(c.can_reply_until))}.</p><p class="err" id="replyErr" hidden></p>`
        : `<div class="hint">Facebook only lets businesses answer for a while after the customer's last message. Answer this one in the ${esc(label)} app.</div>
           <a class="btn ghost" href="${esc(appLink(c))}" target="_blank" rel="noopener">Open ${esc(label)}</a>`;
    } else if (c.phone) {
      const tel = String(c.phone).replace(/[^\d+]/g, '');
      const first = String(c.customer_name || '').split(' ')[0];
      foot = `<div class="calls"><a class="call" href="tel:${esc(tel)}">Call${first ? ' ' + esc(first) : ''}</a><a class="text" href="sms:${esc(tel)}">Text${first ? ' ' + esc(first) : ''}</a></div>` +
        (c.email ? `<a class="btn ghost" href="mailto:${esc(c.email)}">Email${first ? ' ' + esc(first) : ''}</a>` : '');
    } else if (!isMsg(c)) {
      foot = '<p class="muted" style="margin:0">Contact details are cleared from the dashboard after a while. The full lead is still in Steve\'s email.</p>';
    }
    $('pFoot').innerHTML = foot + markBtn;
  }

  async function openConv(id, { push = true } = {}) {
    S.open = id; S.thread = null;
    if (push) history.pushState({ c: id }, '', '/hub/?c=' + id);
    renderPanel();
    try {
      S.thread = await api('thread', { query: { id } });
    } catch (e) {
      S.thread = null; S.open = null; toast(e.message);
    }
    renderPanel();
    $('back').focus();
  }
  function closeConv() {
    S.open = null; S.thread = null;
    renderPanel();
  }

  // ── render + load ─────────────────────────────────────────────────────────
  function render() {
    renderTabs();
    if (!S.feed) return;
    const views = { overview: renderOverview, leads: renderLeads, numbers: renderNumbers, alerts: renderAlerts };
    $('main').innerHTML = views[S.tab]();
  }

  async function loadFeed() {
    S.feed = await api('feed');
    render();
  }
  async function setTab(tab) {
    S.tab = tab;
    history.replaceState(history.state, '', tab === 'overview' ? '/hub/' : '/hub/?tab=' + tab);
    render();
    window.scrollTo(0, 0);
    if (tab === 'numbers') { S.website = await api('website').catch((e) => { toast(e.message); return S.website; }); render(); }
    if (tab === 'alerts') {
      await checkThisPhone().catch(() => {});
      S.prefs = await api('prefs').catch((e) => { toast(e.message); return S.prefs; });
      render();
    }
  }

  // ── events ────────────────────────────────────────────────────────────────
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) { if (S.open) closeConv(); return setTab(t.dataset.tab); }
    const o = e.target.closest('[data-open]');
    if (o) return openConv(Number(o.dataset.open));
    const f = e.target.closest('[data-filter]');
    if (f) { S.filter = f.dataset.filter; return render(); }
    if (e.target.closest('#back') || e.target.closest('#shade')) {
      if (history.state && history.state.c) history.back(); else { closeConv(); history.replaceState(null, '', '/hub/'); }
      return;
    }
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const act = a.dataset.act;
    try {
      if (act === 'mark' && S.thread) {
        const c = S.thread.conversation;
        await api('mark', { body: { id: c.id, done: c.status !== 'done' } });
        S.thread = await api('thread', { query: { id: c.id } });
        renderPanel();
        loadFeed();
      } else if (act === 'sub') { a.disabled = true; await subscribe(); }
      else if (act === 'unsub') { await unsubscribe(); }
      else if (act === 'test') { await api('test-alert', { body: {} }); toast('Test alert sent. It should arrive in a few seconds.'); }
      else if (act === 'logout') { await api('logout', { body: {} }); location.replace('/hub/login/'); }
    } catch (err) {
      a.disabled = false;
      toast(err.message);
    }
  });

  document.addEventListener('change', async (e) => {
    const box = e.target.closest('input[data-src]');
    if (!box) return;
    const src = S.prefs.sources.find((s) => s.key === box.dataset.src);
    const next = { push: src.push, email: src.email, [box.dataset.kind]: box.checked };
    try {
      S.prefs = await api('prefs', { body: { source: src.key, ...next } });
      toast(box.checked ? 'Turned on.' : 'Turned off.');
    } catch (err) {
      box.checked = !box.checked;
      toast(err.message);
    }
  });

  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'replyForm') return;
    e.preventDefault();
    const text = $('replyText').value.trim();
    if (!text || S.sending) return;
    S.sending = true;
    e.target.querySelector('button').disabled = true;
    try {
      await api('reply', { body: { id: S.open, text } });
      S.thread = await api('thread', { query: { id: S.open } });
      S.sending = false;
      renderPanel();
      loadFeed();
    } catch (err) {
      S.sending = false;
      e.target.querySelector('button').disabled = false;
      $('replyErr').textContent = err.message;
      $('replyErr').hidden = false;
    }
  });

  document.addEventListener('input', (e) => {
    if (e.target.id === 'replyText') { e.target.style.height = 'auto'; e.target.style.height = Math.min(140, e.target.scrollHeight) + 'px'; }
  });

  window.addEventListener('popstate', () => {
    const c = Number(new URLSearchParams(location.search).get('c'));
    if (c) openConv(c, { push: false }); else closeConv();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && S.open) $('back').click();
  });

  // Keep the list fresh while the dashboard is open (not while typing a reply).
  setInterval(async () => {
    if (document.hidden) return;
    if (document.activeElement && document.activeElement.id === 'replyText') return;
    await loadFeed().catch(() => {});
    if (S.open && !S.sending) {
      S.thread = await api('thread', { query: { id: S.open } }).catch(() => S.thread);
      renderPanel();
    }
  }, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadFeed().catch(() => {}); });

  // ── start ─────────────────────────────────────────────────────────────────
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/hub/sw.js', { scope: '/hub/' }).catch(() => {});
  loadFeed()
    .then(() => {
      if (S.tab !== 'overview') setTab(S.tab);
      const c = Number(qs.get('c'));
      if (c) openConv(c, { push: false });
    })
    .catch((e) => {
      if (e.message !== 'signed out') $('main').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    });
})();
