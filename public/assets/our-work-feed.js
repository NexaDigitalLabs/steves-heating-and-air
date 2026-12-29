// Approved jobs from Steve's dashboard (hub → Website tab), shown on:
//  - /our-work/      new jobs added to the top of the grid
//  - city and neighborhood pages: a "Recent jobs in <City>" section above the
//    call band, only when that city has approved jobs.
// Data: /api/work?list=1 (public, cached ~1 min). Everything is inserted as text
// or checked URLs, never as raw HTML from the server.
(function () {
  'use strict';

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function safeUrl(u) {
    try { var x = new URL(u, location.origin); return x.protocol === 'https:' || x.origin === location.origin ? x.href : null; } catch (e) { return null; }
  }

  // Same markup as the cards already on /our-work/ (site.css .bp-card).
  function card(j) {
    var url = safeUrl(j.url);
    if (!url) return null;
    var a = el('article', 'bp-card');
    var img = safeUrl(j.cover);
    if (img) {
      var ia = el('a', 'bp-card-img'); ia.href = url;
      var im = el('img'); im.src = img; im.alt = j.title || ''; im.loading = 'lazy';
      ia.appendChild(im); a.appendChild(ia);
    }
    var bd = el('div', 'bp-card-bd');
    var meta = el('div', 'bp-card-meta');
    meta.appendChild(document.createTextNode([j.service, j.city].filter(Boolean).join(' · ') + ' · '));
    meta.appendChild(el('span', 'date', j.date || ''));
    bd.appendChild(meta);
    var h = el('h2', 'bp-card-h'); var ha = el('a', null, j.title || 'Job'); ha.href = url; h.appendChild(ha); bd.appendChild(h);
    if (j.excerpt) bd.appendChild(el('p', 'bp-card-x', j.excerpt));
    var rd = el('a', 'bp-card-rd', 'View job →'); rd.href = url; bd.appendChild(rd);
    a.appendChild(bd);
    return a;
  }

  function get(q) {
    return fetch('/api/work?list=1' + q).then(function (r) { return r.ok ? r.json() : { jobs: [] }; }).then(function (d) { return d.jobs || []; });
  }

  // Our Work page: put new jobs first, skip any already on the page.
  var grid = document.querySelector('.bp-page .bp-grid');
  if (grid && /^\/our-work\/?$/.test(location.pathname)) {
    get('').then(function (jobs) {
      var have = {};
      grid.querySelectorAll('a[href]').forEach(function (a) { have[new URL(a.href, location.origin).pathname] = true; });
      jobs.slice().reverse().forEach(function (j) {
        if (have[j.url]) return;
        var c = card(j);
        if (c) grid.insertBefore(c, grid.firstChild);
      });
    }).catch(function () {});
    return;
  }

  // City / neighborhood pages: city name from the page-context tag.
  var m = document.querySelector('meta[name="page-context"]');
  var pc = m ? m.getAttribute('content') || '' : '';
  var type = pc.split(':')[0];
  if (type !== 'city' && type !== 'neighborhood') return;
  var name = pc.split('|')[1] || '';
  if (type === 'neighborhood') { var p = name.match(/\(([^)]+)\)/); name = p ? p[1] : ''; }
  name = name.trim();
  var band = document.querySelector('.cband');
  if (!name || !band) return;

  get('&city=' + encodeURIComponent(name)).then(function (jobs) {
    if (!jobs.length) return;
    var sec = el('section', 'bp-page'); sec.setAttribute('aria-label', 'Recent jobs in ' + name);
    var c = el('div', 'container');
    var hd = el('div', 'faq-head');
    hd.appendChild(el('div', 'eyebrow', 'Our Work'));
    hd.appendChild(el('h2', null, 'Recent Jobs in ' + name));
    c.appendChild(hd);
    var g = el('div', 'bp-grid');
    jobs.forEach(function (j) { var k = card(j); if (k) g.appendChild(k); });
    c.appendChild(g);
    var more = el('p'); more.style.textAlign = 'center'; more.style.margin = '24px 0 0';
    var ma = el('a', 'btn btn-outline-w', 'See all our work →'); ma.href = '/our-work/'; more.appendChild(ma);
    c.appendChild(more);
    sec.appendChild(c);
    band.parentNode.insertBefore(sec, band);
  }).catch(function () {});
})();
