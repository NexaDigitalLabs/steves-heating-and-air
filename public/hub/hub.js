// Steve's lead hub (/hub/). Talks to /api/hub. Layout follows the Hybrid
// mockup HENDO chose: Overview = A, Reply = slide-in panel, Leads = B inbox,
// Website = C, phone = Hybrid phone. Every customer-written value goes
// through esc() before it reaches the page.
(function () {
  'use strict';

  // ── helpers ───────────────────────────────────────────────────────────────
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CHECK = (n = 14) => `<svg aria-hidden="true" width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>`;
  const STYLE = {
    instagram: ['#FCE7F3', '#9D174D'], facebook: ['#DBEAFE', '#1E40AF'], photo_video: ['#FEE2E2', '#991B1B'],
    quote: ['#D1FAE5', '#065F46'], chat: ['#EDE9FE', '#5B21B6'], hcp: ['#E0E7FF', '#3730A3'], nextdoor: ['#DCFCE7', '#166534'],
  };
  const NOTE = { instagram: 'Instagram DM', facebook: 'Facebook Messenger', photo_video: 'website photo form', quote: 'website quote form', chat: 'website chat', hcp: 'Housecall Pro', nextdoor: 'Nextdoor' };
  const SOURCE_NAMES = { quote: 'Quote form', photo_video: 'Photo/Video', chat: 'Website chat' };
  const WEBSITE = ['quote', 'photo_video', 'chat'];
  const isMsg = (c) => c.channel === 'facebook' || c.channel === 'instagram';
  const TABS = [['overview', 'Overview'], ['leads', 'Leads'], ['website', 'Website']];
  const wide = () => window.matchMedia('(min-width: 900px)').matches;

  // Sample data mode (public/hub/sample.js): ?sample=1 turns it on, ?sample=0 off.
  const SAMPLE_KEY = 'hubSample';
  try {
    const sp = new URLSearchParams(location.search).get('sample');
    if (sp === '1') localStorage.setItem(SAMPLE_KEY, '1');
    if (sp === '0') localStorage.removeItem(SAMPLE_KEY);
  } catch (e) { /* private mode */ }
  const SAMPLE = (() => { try { return localStorage.getItem(SAMPLE_KEY) === '1' && !!window.HubSample; } catch (e) { return false; } })();
  function setSample(on) {
    try { if (on) localStorage.setItem(SAMPLE_KEY, '1'); else localStorage.removeItem(SAMPLE_KEY); } catch (e) { /* ignore */ }
    location.replace('/hub/');
  }

  async function api(a, opts = {}) {
    if (SAMPLE) {
      const r = await window.HubSample.handle(a, opts);
      if (r !== undefined) return r;
    }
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
    if (s < 2 * 86400) return 'Yesterday';
    if (s < 7 * 86400) return Math.floor(s / 86400) + ' days';
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  const agoLong = (iso) => { const a = ago(iso); return /min|hr|days/.test(a) ? a + ' ago' : a; };
  const clock = (iso) => new Date(iso).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const num = (n) => (n == null ? '–' : Number(n).toLocaleString());

  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg; t.setAttribute('role', 'status');
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3200);
  }

  const who = (c) => c.customer_name || (c.customer_handle ? '@' + c.customer_handle : (isMsg(c) ? 'Customer' : 'Website lead'));
  const first = (c) => String(c.customer_name || '').split(' ')[0];
  const title = (c) => who(c) + (c.place ? ' · ' + c.place : '');
  const verb = (c) => (isMsg(c) ? 'Replied' : 'Called');
  const action = (c) => (isMsg(c) ? 'Reply' : c.phone ? 'Call or text' : 'Open');
  const label = (c) => (S.feed && S.feed.labels[c.channel]) || c.channel;
  const tag = (c) => { const [bg, fg] = STYLE[c.channel] || ['#E5E7EB', '#374151']; return `<span class="tag" style="background:${bg};color:${fg}">${esc(label(c))}</span>`; };

  // ── state ─────────────────────────────────────────────────────────────────
  const qs = new URLSearchParams(location.search);
  const S = {
    tab: ['overview', 'leads', 'website', 'alerts', 'numbers'].includes(qs.get('tab')) ? qs.get('tab') : 'overview',
    ch: 'all', status: 'all', q: '',
    feed: null, website: null, prefs: null,
    jobs: null, jobView: 'waiting', jobSel: null, jobEdits: {}, jobF: { service: '', city: '', taken: '30' },
    open: null, thread: null, sending: false,
  };

  // ── header + tabs ─────────────────────────────────────────────────────────
  function renderTabs() {
    const btns = (list) => list.map(([k, l]) => `<button type="button" data-tab="${k}" class="${S.tab === k ? 'on' : ''}" ${S.tab === k ? 'aria-current="page"' : ''}>${l}</button>`).join('');
    $('topTabs').innerHTML = btns(TABS);
    $('bottomTabs').innerHTML = btns(TABS);
    $('alertsBtn').classList.toggle('on', S.tab === 'alerts');
  }

  // ── Overview (mockup A) ───────────────────────────────────────────────────
  function leadRow(c) {
    const done = c.status === 'done';
    const sel = S.open === c.id ? ' sel' : '';
    return `<div class="lead${sel}">
      ${tag(c)}
      <div class="whoBox"><div class="nm">${esc(title(c))}</div><div class="ms">${esc(c.summary || '')}</div></div>
      <div class="doneWrap">${done ? `<span class="donebadge">${CHECK()}${verb(c)}${c.done_by ? ' · ' + esc(c.done_by) : ''}</span>` : ''}</div>
      <span class="when">${esc(ago(c.last_message_at))}</span>
      <button class="act" type="button" data-open="${c.id}">${action(c)}</button>
    </div>`;
  }

  function greeting() {
    const h = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Los_Angeles' }).format(new Date()));
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  }

  function renderOverview() {
    const f = S.feed, st = f.stats;
    const diff = st.newThisWeek - st.lastWeek;
    const diffLine = diff > 0 ? `<div class="s up">${diff} more than last week</div>` : diff < 0 ? `<div class="s down">${-diff} fewer than last week</div>` : '<div class="s">Same as last week</div>';
    const sub = [`${st.sinceNight} new lead${st.sinceNight === 1 ? '' : 's'} since last night`];
    if (st.websiteQueue) sub.push(`${st.websiteQueue.count} job${st.websiteQueue.count === 1 ? '' : 's'} waiting for the website`);
    const rv = st.reviews;
    const srcMax = Math.max(1, ...st.sources30.map((s) => s.n || 0));
    const list = f.conversations.slice(0, 8);
    return `
      <div class="hello"><h1>${greeting()}, ${esc(f.me.name)}</h1><span>${sub.join(' · ')}</span></div>
      <section class="stats">
        <div class="stat"><div class="l">New leads this week</div><div class="n">${st.newThisWeek}</div>${diffLine}</div>
        <div class="stat"><div class="l">Calls from Google</div><div class="n">${num(st.googleCalls7)}</div><div class="s">${st.googleCalls7 == null ? 'Shows after the first nightly update' : 'Business Profile, last 7 days'}</div></div>
        <div class="stat wide"><div class="l">Website visitors</div><div class="n">${num(st.websiteVisitors && st.websiteVisitors.n)}</div><div class="s">${st.websiteVisitors == null ? 'Google Analytics not connected yet' : st.websiteVisitors.topPage ? 'Top page: ' + esc(st.websiteVisitors.topPage) : 'Last 7 days'}</div></div>
        <div class="stat wide rv"><div class="l">Google reviews</div><div class="n">${num(rv && rv.count)}</div><div class="s">${rv ? `${rv.rating ? rv.rating.toFixed(1) + ' average' : ''}${rv.newThisWeek ? ' · ' + rv.newThisWeek + ' new' : ''}` : 'Shows after the first nightly update'}</div></div>
      </section>
      <section class="cols">
        <div class="leadsbox">
          <div class="boxhead"><h2><span class="long">New leads, all channels</span><span class="short">New leads</span></h2><button class="link" type="button" data-tab="leads">Open inbox</button></div>
          ${list.length ? list.map(leadRow).join('') : '<div class="empty">No leads yet. Facebook and Instagram messages and website leads show up here.<br><button type="button" class="link sampleon" data-act="sample-on">Show sample data to see how it works</button></div>'}
        </div>
        <div class="side">
          <div class="card srccard">
            <h2>Where leads came from · 30 days</h2>
            <div class="srcs">${st.sources30.map((s) => `<span>${esc(s.name)}</span><i style="width:${s.n ? Math.max(4, Math.round((s.n / srcMax) * 100)) : 0}%"></i><b>${num(s.n)}</b>`).join('')}</div>
            <button class="link" type="button" data-tab="numbers" style="align-self:flex-start;background:none;border:0;color:#B91C1C;font-weight:600;text-decoration:underline;padding:4px 0;cursor:pointer;font-size:14px">More Google numbers</button>
          </div>
          <div class="card qcard">
            <div style="display:flex;align-items:center"><h2>Waiting for the website</h2>${st.websiteQueue && st.websiteQueue.count ? `<span class="countdot">${st.websiteQueue.count}</span>` : ''}</div>
            ${st.websiteQueue && st.websiteQueue.items.length
              ? `<div class="qthumbs">${st.websiteQueue.items.map((j) => `<button type="button" class="qthumb" data-job="${j.id}"${j.photo ? ` style="background-image:url('${esc(j.photo)}')"` : ''}><span>${esc(j.label)}</span></button>`).join('')}</div>`
              : `<div class="soon">${st.websiteQueue ? 'Nothing waiting. Jobs approved in SocialMob land here for the Our Work page.' : 'Jobs approved in SocialMob will wait here for you to put on the Our Work page. Not connected yet.'}</div>`}
            <button class="darkbtn" type="button" data-tab="website">Review website posts</button>
          </div>
        </div>
      </section>`;
  }

  // ── Leads (mockup B) ──────────────────────────────────────────────────────
  const CHANNELS = [['all', 'All leads'], ['instagram', 'Instagram'], ['facebook', 'Messenger'], ['website', 'Website forms']];
  const STATUSES = [['new', 'Not answered yet'], ['done', 'Answered']];
  const inCh = (c, ch) => ch === 'all' || (ch === 'website' ? WEBSITE.includes(c.channel) : ch === 'msg' ? isMsg(c) : c.channel === ch);
  function filtered() {
    const q = S.q.trim().toLowerCase();
    return S.feed.conversations.filter((c) => inCh(c, S.ch) && (S.status === 'all' || c.status === S.status) &&
      (!q || [c.customer_name, c.customer_handle, c.place, c.phone, c.summary].some((v) => String(v || '').toLowerCase().includes(q))));
  }

  function renderLeads() {
    const all = S.feed.conversations;
    const waiting = all.filter((c) => c.status === 'new').length;
    const nav = `<nav class="chnav" aria-label="Filter leads">
      <div class="h">CHANNELS</div>
      ${CHANNELS.map(([k, l]) => {
        const n = k === 'all' ? waiting : all.filter((c) => inCh(c, k)).length;
        return `<button type="button" data-ch="${k}" class="${S.ch === k ? 'on' : ''}" aria-pressed="${S.ch === k}">${l}<span${k === 'all' && n ? ' class="badge"' : ''}>${n}</span></button>`;
      }).join('')}
      <div class="h h2">STATUS</div>
      ${STATUSES.map(([k, l]) => `<button type="button" data-status="${k}" class="${S.status === k ? 'on' : ''}" aria-pressed="${S.status === k}">${l}<span>${all.filter((c) => c.status === k).length}</span></button>`).join('')}
    </nav>`;
    const list = filtered();
    const chips = `<div class="chips" role="group" aria-label="Show">${[['all', 'All'], ['new', 'Waiting'], ['msg', 'Facebook & Instagram'], ['website', 'Website'], ['done', 'Answered']].map(([k, l]) => {
      const on = (k === 'all' && S.ch === 'all' && S.status === 'all') || (k === 'new' && S.status === 'new') || (k === 'done' && S.status === 'done') || (k === 'website' && S.ch === 'website') || (k === 'msg' && S.ch === 'msg');
      return `<button type="button" data-chip="${k}" class="${on ? 'on' : ''}" aria-pressed="${on}">${l}</button>`;
    }).join('')}</div>`;
    const items = list.length ? list.map((c) => {
      const [, fg] = STYLE[c.channel] || ['', '#374151'];
      return `<button type="button" class="item${S.open === c.id && wide() ? ' sel' : ''}${c.status === 'done' ? ' done' : ''}" data-open="${c.id}">
        <div class="top" style="color:${fg}">${esc(label(c))}<span>${esc(ago(c.last_message_at))}</span></div>
        <div class="nm">${esc(title(c))}${c.status === 'done' ? ' · ' + verb(c) : ''}</div>
        <div class="ms">${esc(c.summary || '')}</div></button>`;
    }).join('') : '<div class="empty">Nothing here.</div>';
    const conv = S.open && S.thread && wide() ? convPane() : `<div class="pick">${S.open ? 'Loading…' : 'Pick a lead to see the conversation.'}</div>`;
    return `<div class="inbox">${nav}
      <section class="ilist"><div class="search"><label for="q">Search leads</label><input id="q" type="search" placeholder="Name, city, phone" value="${esc(S.q)}" autocomplete="off"></div>${chips}<div id="items">${items}</div></section>
      <section class="iconv" aria-label="Conversation">${conv}</section></div>`;
  }

  // ── conversation pieces ───────────────────────────────────────────────────
  function attachmentHtml(a) {
    if (!a || !a.url) return a && a.type ? `<small>[${esc(a.type)}]</small>` : '';
    if (a.type === 'image') return `<a href="${esc(a.url)}" target="_blank" rel="noopener"><img src="${esc(a.url)}" alt="Photo from the customer" loading="lazy"></a>`;
    return `<a href="${esc(a.url)}" target="_blank" rel="noopener">Open ${esc(a.type || 'attachment')}</a>`;
  }
  function appLink(c) {
    if (c.channel === 'instagram') return c.customer_handle ? 'https://ig.me/m/' + encodeURIComponent(c.customer_handle) : 'https://www.instagram.com/direct/inbox/';
    return 'https://business.facebook.com/latest/inbox/all';
  }
  function threadHtml(c, messages) {
    let top = '';
    if (!isMsg(c)) {
      const d = c.details || {};
      const facts = [['Phone', c.phone], ['Email', c.email], ['Area', c.place], ['How soon', d.urgency], ['Property', d.property], ['Best time', d.best_time], ['Sent', d.media === 'video' ? 'A video' : d.media === 'photos' ? 'Photos' : null], ['Page', d.page]].filter((x) => x[1]);
      if (facts.length) top = `<dl class="facts">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
      if (c.channel === 'photo_video') top += '<div class="sysnote">The photos or video are in the lead email Steve got.</div>';
    }
    const bubbles = messages.length
      ? messages.map((m) => `<div class="bub ${m.direction === 'out' ? 'out' : 'in'}">${esc(m.text || '')}${(m.attachments || []).map(attachmentHtml).join('')}<small>${m.direction === 'out' && m.sent_by ? esc(m.sent_by) + ' · ' : ''}${esc(clock(m.sent_at))}</small></div>`).join('')
      : (c.summary ? `<div class="bub in">${esc(c.summary)}</div>` : '');
    const note = isMsg(c) ? `<div class="sysnote">Replying here sends it in ${esc(label(c))}</div>` : '';
    return top + bubbles + note;
  }
  function markBtn(c) {
    const done = c.status === 'done';
    return `<button class="ghost ${done ? 'is' : ''}" type="button" data-act="mark">${done ? CHECK(16) + verb(c) + (c.done_by ? ' · ' + esc(c.done_by) : '') : (isMsg(c) ? 'Mark replied' : 'Mark called')}</button>`;
  }
  function secondaryBtn(c) {
    if (isMsg(c)) return `<a class="ghost" href="${esc(appLink(c))}" target="_blank" rel="noopener">Open in ${esc(label(c))}</a>`;
    if (c.email) return `<a class="ghost" href="mailto:${esc(c.email)}">Email${first(c) ? ' ' + esc(first(c)) : ''}</a>`;
    return '';
  }
  function replyArea(c) {
    if (isMsg(c)) {
      const openWin = c.can_reply_until && new Date(c.can_reply_until) > new Date();
      if (!openWin) return `<div class="hint">Facebook only lets businesses answer for a while after the customer's last message. Answer this one in the ${esc(label(c))} app.</div>`;
      return `<form class="reply" id="replyForm"><div class="f"><label for="replyText">Reply to ${esc(first(c) || who(c))}</label><textarea id="replyText" rows="1" placeholder="Type a reply" maxlength="1000"></textarea></div><button class="send" type="submit" ${S.sending ? 'disabled' : ''}>Send</button></form><p class="err" id="replyErr" hidden></p>`;
    }
    if (c.phone) {
      const tel = String(c.phone).replace(/[^\d+]/g, '');
      const f = first(c);
      return `<div class="calls"><a class="call" href="tel:${esc(tel)}">Call${f ? ' ' + esc(f) : ''}</a><a class="text" href="sms:${esc(tel)}">Text${f ? ' ' + esc(f) : ''}</a></div>`;
    }
    return '<p class="muted" style="margin:0">Contact details are cleared from the dashboard after a while. The full lead is still in Steve\'s email.</p>';
  }

  // B's right-hand column
  function convPane() {
    const c = S.thread.conversation;
    return `<div class="convhead"><div><div class="t">${esc(who(c))}</div><div class="muted">${c.place ? esc(c.place) + ' · ' : ''}came in through ${esc(NOTE[c.channel] || label(c))} · ${esc(agoLong(c.last_message_at))}</div></div>
        <div class="convbtns">${markBtn(c)}${secondaryBtn(c)}</div></div>
      <div class="thread" id="thread">${threadHtml(c, S.thread.messages)}</div>
      <div class="foot">${replyArea(c)}</div>`;
  }

  // The Hybrid slide-in panel (desktop) / full screen (phone)
  function renderPanel() {
    const inPane = wide() && S.tab === 'leads';
    const show = !!S.open && !inPane;
    $('panel').hidden = !show;
    $('shade').hidden = !show;
    if (!show) return;
    if (!S.thread) { $('panel').innerHTML = '<div class="phead"><div class="t" id="pName">Loading…</div></div>'; return; }
    const c = S.thread.conversation;
    $('panel').innerHTML = `
      <div class="phead">
        <button class="back" type="button" data-act="close">Back</button>
        <div style="flex:1;min-width:0">
          <span class="tagline">${tag(c)}</span>
          <div class="t" id="pName">${esc(title(c))}</div>
          <div class="sub">${esc(agoLong(c.last_message_at))} · ${esc(NOTE[c.channel] || label(c))}</div>
        </div>
        <button class="close" type="button" data-act="close">Close</button>
      </div>
      <div class="thread" id="thread">${threadHtml(c, S.thread.messages)}</div>
      <div class="foot">${replyArea(c)}<div class="row2">${markBtn(c)}${secondaryBtn(c)}</div></div>`;
    const th = $('thread'); th.scrollTop = th.scrollHeight;
  }

  async function openConv(id, { push = true } = {}) {
    S.open = id; S.thread = null;
    if (push) history.pushState({ c: id }, '', '/hub/?' + (S.tab !== 'overview' ? 'tab=' + S.tab + '&' : '') + 'c=' + id);
    render();
    try { S.thread = await api('thread', { query: { id } }); }
    catch (e) { S.open = null; toast(e.message); }
    render();
    const th = $('thread'); if (th) th.scrollTop = th.scrollHeight;
    const focus = document.querySelector(wide() && S.tab === 'leads' ? '#replyText' : '#panel .close, #panel .back');
    if (focus && focus.offsetParent) focus.focus();
  }
  function closeConv() { S.open = null; S.thread = null; render(); }
  async function refreshThread() {
    if (!S.open) return;
    S.thread = await api('thread', { query: { id: S.open } }).catch(() => S.thread);
    render();
  }

  // ── Website (mockup C) ────────────────────────────────────────────────────
  // ── Website tab = mockup C: the Our Work page queue ─────────────────────
  const VIEWS = [['waiting', 'Waiting'], ['approved', 'On website'], ['skipped', 'Skipped']];
  const TAKEN = [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['all', 'Any time']];
  const jobDate = (j) => j.taken_at || j.created_at;
  const day = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  // The card already shows the city under the name, so drop a trailing ", City".
  const cardName = (j) => { const t = j.title || j.service || 'Job'; return j.city ? t.replace(new RegExp(',\\s*' + j.city.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i'), '') : t; };
  const photosOf = (j) => (Array.isArray(j.photos) ? j.photos : []);
  // Card-size copy of photo i (640 px), when the server made one.
  const thumbOf = (j, i) => (Array.isArray(j.thumbs) && j.thumbs[i]) || photosOf(j)[i];
  const mediaLine = (j) => { const n = photosOf(j).length; return j.video_url && !n ? '1 video' : n + ' photo' + (n === 1 ? '' : 's') + (j.video_url ? ' · 1 video' : ''); };
  const edit = (j) => ({ title: j.title, write_up: j.write_up || '', city: j.city || '', cover_index: j.cover_index || 0, ...(S.jobEdits[j.id] || {}) });
  const jobOk = (j) => {
    const f = S.jobF;
    if (f.service && j.service !== f.service) return false;
    if (f.city && j.city !== f.city) return false;
    if (f.taken !== 'all' && Date.now() - new Date(jobDate(j)).getTime() > Number(f.taken) * 86400_000) return false;
    return true;
  };
  const opts = (vals, cur, all) => `<option value="">${all}</option>` + vals.map((v) => `<option ${v === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');

  function renderWebsite() {
    const head = `<div class="pagehead"><div><h1>Our Work page</h1><div class="sub">Pick which jobs show on the Our Work page of the website. Nothing goes up until you approve it.</div></div><a href="/our-work/" target="_blank" rel="noopener">View the live page</a></div>`;
    if (!S.jobs) return head + '<p class="muted">Loading…</p>';
    const all = S.jobs.jobs;
    const uniq = (k) => [...new Set(all.map((j) => j[k]).filter(Boolean))].sort();
    const shown = all.filter(jobOk);
    const list = shown.filter((j) => j.status === S.jobView);
    if (!list.some((j) => j.id === S.jobSel)) S.jobSel = list.length ? list[0].id : null;
    const sel = list.find((j) => j.id === S.jobSel);
    const f = S.jobF;
    const filters = `<div class="qfilters">
        <div class="seg" role="group" aria-label="Show">${VIEWS.map(([k, l]) => `<button type="button" data-jview="${k}" class="${S.jobView === k ? 'on' : ''}" aria-pressed="${S.jobView === k}">${l} · ${shown.filter((j) => j.status === k).length}</button>`).join('')}</div>
        <label>Service<select data-jf="service">${opts(uniq('service'), f.service, 'All services')}</select></label>
        <label>City<select data-jf="city">${opts(uniq('city'), f.city, 'All cities')}</select></label>
        <label>Taken<select data-jf="taken">${TAKEN.map(([k, l]) => `<option value="${k}" ${f.taken === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>`;
    const note = '<div class="qnote">Every job approved in SocialMob lands here, already sorted by service and city.</div>';
    const empty = { waiting: 'Nothing waiting right now.', approved: 'No jobs on the website yet.', skipped: 'No skipped jobs.' }[S.jobView];
    const cards = list.length ? list.map((j) => {
      const p = photosOf(j), cover = p[j.cover_index] ? thumbOf(j, j.cover_index) : thumbOf(j, 0);
      const badge = { waiting: ['#FEF3C7', '#92400E', 'Waiting'], approved: ['#D1FAE5', '#065F46', 'On website'], skipped: ['#F3F4F6', '#374151', 'Skipped'] }[j.status];
      return `<button type="button" class="qjob ${j.id === S.jobSel ? 'on' : ''}" data-job="${j.id}">
        <span class="ph"${cover ? ` style="background-image:url('${esc(cover)}')"` : ''}>${cover ? '' : (j.video_url ? 'video' : 'photo')}</span>
        <span class="tx"><b>${esc(cardName(j))}</b><span>${esc([j.city, day(jobDate(j)), mediaLine(j)].filter(Boolean).join(' · '))}</span></span>
        <span class="tag" style="background:${badge[0]};color:${badge[1]}">${badge[2]}</span></button>`;
    }).join('') : `<div class="soon">${S.jobs.connected ? empty : 'Not connected yet. Once SocialMob starts sending jobs, each one Steve approves there shows up here.'}</div>`;
    return head + filters + `<section class="qcols"><div class="qlist">${cards}${note}</div>${sel ? renderJob(sel) : `<div class="qedit"><div class="soon">Pick a job on the left to see its photos and write-up.</div></div>`}</section>`;
  }

  function renderJob(j) {
    const e = edit(j), p = photosOf(j);
    const pics = p.length ? p.map((u, i) => `<button type="button" class="qpic ${i === e.cover_index ? 'cover' : ''}" data-cover="${i}" style="background-image:url('${esc(thumbOf(j, i))}')" aria-label="Use photo ${i + 1} as the cover" aria-pressed="${i === e.cover_index}">${i === e.cover_index ? '<span>Cover photo</span>' : ''}</button>`).join('')
      : '<div class="qpic cover"><span>No photos</span></div>';
    const chips = [j.service && `Service: ${j.service}`, e.city && `Also shows on the ${e.city} page`].filter(Boolean);
    const cl = (S.jobs && S.jobs.cities) || { main: [], more: [] };
    const city = `<div class="fl"><span>City${e.city ? '' : ' <span class="need">· pick one so it also shows on that city\'s page</span>'}</span>
        <div class="qcity">${cl.main.map((c) => `<button type="button" data-city="${esc(c)}" class="${c === e.city ? 'on' : ''}" aria-pressed="${c === e.city}">${esc(c)}</button>`).join('')}
        <select id="jobCityMore" aria-label="More cities"><option value="">More cities…</option>${cl.more.map((c) => `<option ${c === e.city ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div></div>`;
    const decided = j.decided_by ? `<span class="muted">${j.status === 'approved' ? 'Approved' : 'Skipped'} by ${esc(j.decided_by)} · ${esc(day(j.decided_at))}</span>` : '';
    const buttons = j.status === 'waiting'
      ? `<button type="button" class="qbtn red" data-jact="approved">Approve for website</button><button type="button" class="qbtn" data-jact="preview">Preview page</button><button type="button" class="qbtn plain" data-jact="skipped">Skip this job</button>`
      : `${j.status === 'approved' && j.slug ? `<a class="qbtn" href="/our-work/${esc(j.slug)}/" target="_blank" rel="noopener" style="text-decoration:none">View on the website</a>` : `<button type="button" class="qbtn" data-jact="preview">Preview page</button>`}${j.status === 'approved' ? '<button type="button" class="qbtn red" data-jact="approved">Save changes</button>' : ''}${decided}<button type="button" class="qbtn plain" data-jact="waiting">${j.status === 'approved' ? 'Take it off the website' : 'Move back to waiting'}</button>`;
    return `<div class="qedit">
      <div class="qpics">${pics}</div>
      <label class="fl">Page title<input id="jobTitle" value="${esc(e.title)}" maxlength="120"></label>
      ${city}
      <div class="qtwo">
        <div class="fl">Social caption (already posted)<div class="cap">${esc(j.social_caption || '—')}</div></div>
        <label class="fl">Website write-up (written for the site)<textarea id="jobWrite" rows="6" maxlength="3000">${esc(e.write_up)}</textarea></label>
      </div>
      ${chips.length ? `<div class="qchips">${chips.map((c) => `<span>${esc(c)}</span>`).join('')}</div>` : ''}
      <div class="qacts">${buttons}</div>
    </div>`;
  }

  function previewJob(j) {
    const e = edit(j), p = photosOf(j), cover = p[e.cover_index] || p[0];
    const d = $('jobPreview');
    d.innerHTML = `<div class="pv"><div class="pvbar"><b>Preview: how it will look on the Our Work page</b><button type="button" class="qbtn" data-jact="close-preview">Close</button></div>
      ${cover ? `<img src="${esc(cover)}" alt="">` : ''}
      <h2>${esc(e.title || 'Untitled job')}</h2>
      ${(e.write_up || '').split(/\n+/).filter(Boolean).map((x) => `<p>${esc(x)}</p>`).join('')}
      ${p.length > 1 ? `<div class="pvmore">${p.map((_, i) => i).filter((i) => i !== e.cover_index).map((i) => `<img src="${esc(thumbOf(j, i))}" alt="">`).join('')}</div>` : ''}</div>`;
    d.showModal();
  }

  async function loadJobs() {
    S.jobs = await api('jobs').catch((e) => { toast(e.message); return S.jobs || { connected: false, jobs: [] }; });
    render();
  }

  async function decideJob(status) {
    const j = S.jobs.jobs.find((x) => x.id === S.jobSel);
    if (!j) return;
    const body = { id: j.id, status };
    if (status === 'approved') Object.assign(body, edit(j));
    const was = j.status;
    const { job } = await api('job-decide', { body });
    Object.assign(j, job);
    delete S.jobEdits[j.id];
    if (SAMPLE) toast(status === 'approved' ? 'Sample mode: approved here only. Nothing goes on the real website.' : status === 'skipped' ? 'Skipped.' : 'Moved back to waiting.');
    else toast(status === 'approved' && was === 'approved' ? 'Saved. The website shows it within about a minute.' : status === 'approved' ? 'Approved. It will be on the Our Work page within about a minute.' : status === 'skipped' ? 'Skipped.' : 'Moved back to waiting.');
    render();
    loadFeed().catch(() => {});
  }

  // ── Google numbers (linked from "Where leads came from") ─────────────────
  function change(p) {
    if (!p.before) return '';
    const pct = Math.round(((p.now - p.before) / p.before) * 100);
    if (!pct) return '<div class="s">same as the 4 weeks before</div>';
    return `<div class="s ${pct > 0 ? 'up' : 'down'}">${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs the 4 weeks before</div>`;
  }
  function bars(items, nameOf = (x) => x.name) {
    const max = Math.max(1, ...items.map((x) => x.n));
    // x.text replaces the number (e.g. "under 15"); x.rough draws a lighter bar.
    return `<div class="bars">${items.map((x) => `<div class="bar${x.rough ? ' rough' : ''}"><span>${esc(nameOf(x))}</span><b>${esc(x.text || x.n)}</b><i><span style="width:${Math.round((x.n / max) * 100)}%"></span></i></div>`).join('')}</div>`;
  }
  function renderNumbers() {
    const w = S.website;
    if (!w) return '<div class="pagehead"><h1>Google numbers</h1></div><p class="muted">Loading…</p>';
    const g = w.google;
    const through = g.throughDay ? new Date(g.throughDay + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '';
    const month = w.keywords.month ? new Date(w.keywords.month + 'T12:00:00').toLocaleDateString('en-US', { month: 'long' }) : '';
    return `<div class="pagehead"><div><h1>Google numbers</h1><div class="sub">Steve's Google Business Profile, last 4 weeks${through ? ' (Google counts through ' + esc(through) + ')' : ''}.</div></div></div>
      ${g.hasData ? `<section class="stats">
        <div class="stat"><div class="l">Calls</div><div class="n">${g.calls.now}</div>${change(g.calls)}</div>
        <div class="stat"><div class="l">Website visits</div><div class="n">${g.websiteClicks.now}</div>${change(g.websiteClicks)}</div>
        <div class="stat"><div class="l">Directions</div><div class="n">${g.directions.now}</div>${change(g.directions)}</div>
        <div class="stat"><div class="l">Times shown on Google</div><div class="n">${g.views.now.toLocaleString()}</div>${change(g.views)}</div>
      </section>` : '<div class="card"><div class="soon">Google numbers appear after the first nightly update.</div></div>'}
      <section class="cols">
        <div class="card" style="flex:1 1 360px"><h2>What people searched to find Steve${month ? ' in ' + esc(month) : ''}</h2>${w.keywords.list.length ? bars(w.keywords.list.map((k) => (k.count != null ? { name: k.term, n: k.count } : { name: k.term, n: k.under || 0, text: 'under ' + k.under, rough: true }))) + (w.keywords.list.some((k) => k.count == null) ? '<p class="muted" style="font-size:13px">Google only gives exact counts for searches made 15 or more times in a month. Below that it just says "under 15".</p>' : '') : '<div class="soon">Search terms appear after the first nightly update.</div>'}</div>
        <div class="card" style="flex:1 1 360px"><h2>Website leads, last 30 days: ${w.siteLeads.total}</h2>${w.siteLeads.total ? `<b style="font-size:14px">How they reached out</b>${bars(w.siteLeads.bySource, (x) => SOURCE_NAMES[x.name] || x.name)}<b style="font-size:14px">Page they were on</b>${bars(w.siteLeads.byPage)}` : ''}</div>
      </section>`;
  }

  // ── Alerts ────────────────────────────────────────────────────────────────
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
    if (!p) return '<div class="pagehead"><h1>Alerts</h1></div><p class="muted">Loading…</p>';
    let phone;
    if (!pushSupported()) {
      phone = isIOS() && !standalone()
        ? `<div class="hint"><b>On iPhone, alerts need the app on your home screen first.</b><br>Tap the Share button in Safari, choose <b>Add to Home Screen</b>, then open <b>Steve's Leads</b> from your home screen and come back here.</div>`
        : `<div class="hint">This browser can't show alerts. Try Chrome or Safari, or the app on your phone's home screen.</div>`;
    } else if (Notification.permission === 'denied') {
      phone = `<div class="hint">Alerts are blocked for this app in your settings. Turn notifications on for Steve's Leads, then come back.</div>`;
    } else if (thisPhoneOn) {
      phone = `<div class="ok">Alerts are on for this device.</div><div class="btnrow"><button class="red" type="button" data-act="test">Send a test alert</button><button class="ghost" style="flex:none" type="button" data-act="unsub">Turn off on this device</button></div>`;
    } else {
      phone = `<p class="muted" style="margin:0">Turn this on for each phone or computer you want alerts on.</p><div class="btnrow"><button class="red" type="button" data-act="sub">Turn on alerts on this device</button></div>`;
    }
    const rows = p.sources.map((s) => `<div class="switchrow"><span class="lbl">${esc(s.label)}</span>
      <label class="tog"><input type="checkbox" data-src="${esc(s.key)}" data-kind="push" ${s.push ? 'checked' : ''} aria-label="${esc(s.label)}: phone alert">Phone</label>
      <label class="tog"><input type="checkbox" data-src="${esc(s.key)}" data-kind="email" ${s.email ? 'checked' : ''} aria-label="${esc(s.label)}: email">Email</label></div>`).join('');
    return `<div class="pagehead"><h1>Alerts</h1></div>
      <section class="cols">
        <div class="card" style="flex:1 1 360px"><h2>This device</h2>${phone}</div>
        <div class="card" style="flex:2 1 420px"><h2>What you get alerts for</h2>
          <p class="muted" style="margin:0">Already get alerts for something somewhere else, like Housecall Pro? Switch it off here so you're not pinged twice. These switches are just for you, ${esc(S.feed ? S.feed.me.name : '')}. Emails go to ${esc(p.email)}.</p>
          <div>${rows}</div></div>
      </section>
      <div class="card"><h2>Sample data</h2><p class="muted" style="margin:0">Fills the dashboard with made-up leads and jobs so you can try it out: open leads, reply, mark them called, approve jobs. Nothing is sent, saved or put on the website.</p>
        <div class="btnrow">${SAMPLE ? '<button class="ghost" style="flex:none" type="button" data-act="sample-off">Turn off sample data</button>' : '<button class="red" type="button" data-act="sample-on">Show sample data</button>'}</div></div>
      <div class="btnrow"><button class="ghost" style="flex:none" type="button" data-act="logout">Sign out</button></div>`;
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

  // ── sample data mode ──────────────────────────────────────────────────────
  function sampleBar() {
    return `<div class="samplebar" role="note"><div><b>Sample data</b> · Nothing here is real. Replies aren't sent, nothing goes on the website, and no one gets an alert.</div>
      <div class="sbtns"><button type="button" data-act="sample-arrive">Show a new lead coming in</button><button type="button" class="off" data-act="sample-off">Turn off sample data</button></div></div>`;
  }
  async function sampleArrive() {
    const c = window.HubSample.arrive();
    await loadFeed();
    toast(`New lead from ${label(c)}: ${who(c)}${c.place ? ', ' + c.place : ''}`);
  }

  // ── render + load ─────────────────────────────────────────────────────────
  function render() {
    renderTabs();
    if (S.feed) {
      const views = { overview: renderOverview, leads: renderLeads, website: renderWebsite, numbers: renderNumbers, alerts: renderAlerts };
      const main = $('main');
      const full = S.tab === 'leads' && wide();
      main.style.maxWidth = full ? 'none' : '';
      main.style.padding = full ? '0' : '';
      const hadFocus = document.activeElement && document.activeElement.id === 'q';
      const caret = hadFocus ? document.activeElement.selectionStart : null;
      main.innerHTML = (SAMPLE ? sampleBar() : '') + views[S.tab]();
      if (hadFocus && $('q')) { $('q').focus(); try { $('q').setSelectionRange(caret, caret); } catch (e) { /* ignore */ } }
      const th = S.tab === 'leads' && wide() && $('thread');
      if (th) th.scrollTop = th.scrollHeight;
    }
    renderPanel();
  }

  async function loadFeed() { S.feed = await api('feed'); render(); }

  async function setTab(tab) {
    if (S.open && !(tab === 'leads' && wide())) { S.open = null; S.thread = null; }
    S.tab = tab;
    history.replaceState(null, '', tab === 'overview' ? '/hub/' : '/hub/?tab=' + tab);
    render();
    window.scrollTo(0, 0);
    if (tab === 'website') await loadJobs();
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
    if (t) { e.preventDefault(); return setTab(t.dataset.tab); }
    const o = e.target.closest('[data-open]');
    if (o) return openConv(Number(o.dataset.open));
    const ch = e.target.closest('[data-ch]');
    if (ch) { S.ch = ch.dataset.ch; S.status = 'all'; return render(); }
    const stt = e.target.closest('[data-status]');
    if (stt) { S.status = S.status === stt.dataset.status ? 'all' : stt.dataset.status; return render(); }
    const jv = e.target.closest('[data-jview]');
    if (jv) { S.jobView = jv.dataset.jview; S.jobSel = null; return render(); }
    const jb = e.target.closest('[data-job]');
    if (jb) {
      S.jobSel = Number(jb.dataset.job);
      if (S.tab !== 'website') { const j = S.jobs; await setTab('website'); if (!j) S.jobView = 'waiting'; return; }
      render();
      if (!wide()) document.querySelector('.qedit')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const cv = e.target.closest('[data-cover]');
    if (cv && S.jobSel) { S.jobEdits[S.jobSel] = { ...(S.jobEdits[S.jobSel] || {}), cover_index: Number(cv.dataset.cover) }; return render(); }
    const cb = e.target.closest('[data-city]');
    if (cb && S.jobSel) { S.jobEdits[S.jobSel] = { ...(S.jobEdits[S.jobSel] || {}), city: cb.dataset.city }; return render(); }
    const ja = e.target.closest('[data-jact]');
    if (ja) {
      const k = ja.dataset.jact;
      if (k === 'close-preview') return $('jobPreview').close();
      const j = S.jobs && S.jobs.jobs.find((x) => x.id === S.jobSel);
      if (k === 'preview') return j && previewJob(j);
      ja.disabled = true;
      try { await decideJob(k); } catch (err) { ja.disabled = false; toast(err.message); }
      return;
    }
    const chip = e.target.closest('[data-chip]');
    if (chip) {
      const k = chip.dataset.chip;
      S.ch = k === 'website' ? 'website' : k === 'msg' ? 'msg' : 'all';
      S.status = k === 'new' || k === 'done' ? k : 'all';
      return render();
    }
    if (e.target.closest('#shade')) return closeFromUi();
    const a = e.target.closest('[data-act]');
    if (!a) return;
    const act = a.dataset.act;
    try {
      if (act === 'close') return closeFromUi();
      if (act === 'sample-on') return setSample(true);
      if (act === 'sample-off') return setSample(false);
      if (act === 'sample-arrive') return sampleArrive();
      if (act === 'mark' && S.thread) {
        const c = S.thread.conversation;
        await api('mark', { body: { id: c.id, done: c.status !== 'done' } });
        await refreshThread();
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
  function closeFromUi() {
    if (history.state && history.state.c) history.back();
    else { closeConv(); history.replaceState(null, '', S.tab === 'overview' ? '/hub/' : '/hub/?tab=' + S.tab); }
  }

  document.addEventListener('input', (e) => {
    if (e.target.id === 'q') { S.q = e.target.value; render(); }
    if ((e.target.id === 'jobTitle' || e.target.id === 'jobWrite') && S.jobSel) {
      S.jobEdits[S.jobSel] = { ...(S.jobEdits[S.jobSel] || {}), [e.target.id === 'jobTitle' ? 'title' : 'write_up']: e.target.value };
    }
    if (e.target.id === 'replyText') { e.target.style.height = 'auto'; e.target.style.height = Math.min(140, e.target.scrollHeight) + 'px'; }
  });

  document.addEventListener('change', async (e) => {
    const jf = e.target.closest('select[data-jf]');
    if (jf) { S.jobF[jf.dataset.jf] = jf.value; return render(); }
    if (e.target.id === 'jobCityMore' && S.jobSel && e.target.value) { S.jobEdits[S.jobSel] = { ...(S.jobEdits[S.jobSel] || {}), city: e.target.value }; return render(); }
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
      S.sending = false;
      await refreshThread();
      loadFeed();
    } catch (err) {
      S.sending = false;
      e.target.querySelector('button').disabled = false;
      $('replyErr').textContent = err.message;
      $('replyErr').hidden = false;
    }
  });

  window.addEventListener('popstate', () => {
    const c = Number(new URLSearchParams(location.search).get('c'));
    if (c) openConv(c, { push: false }); else closeConv();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.open && !(wide() && S.tab === 'leads')) closeFromUi(); });
  window.matchMedia('(min-width: 900px)').addEventListener('change', () => render());

  // Keep things fresh while the dashboard is open (not while typing).
  setInterval(async () => {
    if (document.hidden) return;
    const id = document.activeElement && document.activeElement.id;
    if (id === 'replyText' || id === 'q' || id === 'jobTitle' || id === 'jobWrite') return;
    await loadFeed().catch(() => {});
    if (S.open && !S.sending) await refreshThread();
  }, 60_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadFeed().catch(() => {}); });

  // ── start ─────────────────────────────────────────────────────────────────
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/hub/sw.js', { scope: '/hub/' }).catch(() => {});
  window.HubSample && (window.HubSample.toast = toast);
  (SAMPLE ? fetch('/api/hub?a=me', { credentials: 'same-origin' }).then(async (r) => {
    if (r.status === 401) { location.replace('/hub/login/'); throw new Error('signed out'); }
    const j = await r.json().catch(() => ({}));
    window.HubSample.setName(j.name);
  }) : Promise.resolve())
    .then(loadFeed)
    .then(async () => {
      if (S.tab !== 'overview') await setTab(S.tab);
      const c = Number(qs.get('c'));
      if (c) openConv(c, { push: false });
    })
    .catch((e) => { if (e.message !== 'signed out') $('main').innerHTML = `<div class="empty">${esc(e.message)}</div>`; });
})();
