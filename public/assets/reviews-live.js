/* reviews-live.js — swaps in Steve's live Google review count (and, on /reviews/,
   his newest five-star Google reviews) from /api/reviews.
   Markup it looks for:
     <span data-rc>840</span>+          -> rounded down to the nearest 10 ("850")
     <span data-rc="exact">843</span>   -> exact count
     <a data-maps-link href="...">      -> his Google Maps profile
     <div id="live-reviews">            -> review cards grid (/reviews/ only)
     <div id="live-carousel">           -> homepage carousel: newest Google reviews go first
   If the request fails, the numbers already in the HTML stay. */
(function () {
  'use strict';

  function run() {
    var counts = document.querySelectorAll('[data-rc]');
    var grid = document.getElementById('live-reviews');
    var links = document.querySelectorAll('[data-maps-link]');
    var carousel = document.getElementById('live-carousel');
    if (!counts.length && !grid && !links.length && !carousel) return;

    fetch('/api/reviews')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d) return;
        if (d.count && d.count > 0) {
          var rounded = Math.floor(d.count / 10) * 10;
          counts.forEach(function (el) {
            el.textContent = el.getAttribute('data-rc') === 'exact' ? d.count : rounded;
          });
        }
        if (d.mapsUri) links.forEach(function (a) { a.href = d.mapsUri; });
        if (grid && d.reviews && d.reviews.length >= 3) showReviews(grid, d.reviews);
        if (carousel && d.reviews && d.reviews.length >= 3) showCarousel(carousel, d.reviews);
      })
      .catch(function () { /* keep the static HTML */ });
  }

  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function card(r) {
    var a = el('article', 'revpg-card revpg-card--live');
    var q = el('div', 'revpg-quote-mark', '“'); q.setAttribute('aria-hidden', 'true');
    var s = el('div', 'revpg-stars', '★★★★★'); s.setAttribute('aria-label', '5 out of 5 stars');
    var body = el('p', 'revpg-body', r.text.length > 420 ? r.text.slice(0, 400).replace(/\s+\S*$/, '') + '…' : r.text);
    var foot = el('div', 'revpg-foot');
    var who = el('div', 'revpg-author');
    who.appendChild(el('strong', null, r.name));
    var d = new Date(r.date);
    if (!isNaN(d)) who.appendChild(el('span', 'revpg-date', MONTHS[d.getMonth()] + ' ' + d.getFullYear()));
    var src = el('div', 'revpg-source revpg-source--google');
    src.setAttribute('aria-label', 'Review from Google');
    var img = el('img'); img.src = '/images/google-logo.png'; img.alt = ''; img.setAttribute('aria-hidden', 'true');
    src.appendChild(img); src.appendChild(el('span', null, 'Google'));
    foot.appendChild(who); foot.appendChild(src);
    a.appendChild(q); a.appendChild(s); a.appendChild(body); a.appendChild(foot);
    return a;
  }

  // Replace the hand-picked Google cards with the live ones; keep the Yelp cards after them.
  function showReviews(grid, reviews) {
    grid.querySelectorAll('.revpg-card').forEach(function (c) {
      if (c.querySelector('.revpg-source--google')) c.remove();
    });
    var first = grid.firstChild;
    reviews.forEach(function (r) { grid.insertBefore(card(r), first); });
  }

  // "Bob Mcdonald" and "Bob M." are the same person: first name + last initial.
  function key(name) {
    var p = String(name || '').toLowerCase().replace(/[^a-z\s]/g, '').trim().split(/\s+/);
    return p[0] + ' ' + (p.length > 1 ? p[p.length - 1][0] : '');
  }

  // Homepage carousel: newest Google reviews first, then the hand-picked ones
  // (Google and Yelp) that aren't already shown. The carousel re-measures itself.
  function showCarousel(carousel, reviews) {
    var track = carousel.querySelector('.rev-track');
    if (!track) return;
    var seen = {};
    reviews.forEach(function (r) { seen[key(r.name)] = true; });
    track.querySelectorAll('.rc').forEach(function (c) {
      var who = c.querySelector('.rc-au strong');
      if (who && seen[key(who.textContent)]) c.remove();
    });
    var first = track.firstChild;
    reviews.forEach(function (r) {
      var c = el('div', 'rc');
      var s = el('div', 'rc-st', '\u2605\u2605\u2605\u2605\u2605'); s.setAttribute('aria-label', '5 out of 5 stars');
      var t = el('p', 'rc-tx', r.text.length > 320 ? r.text.slice(0, 300).replace(/\s+\S*$/, '') + '\u2026' : r.text);
      var au = el('div', 'rc-au');
      au.appendChild(el('strong', null, r.name));
      au.appendChild(document.createTextNode(' '));
      var src = el('span', 'rc-source rc-source-google'); src.setAttribute('aria-label', 'Review from Google');
      var img = el('img'); img.src = '/images/google-logo.png'; img.alt = 'Google';
      src.appendChild(img); au.appendChild(src);
      c.appendChild(s); c.appendChild(t); c.appendChild(au);
      track.insertBefore(c, first);
    });
    carousel.dispatchEvent(new Event('reviews:live'));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run);
  else run();
})();
