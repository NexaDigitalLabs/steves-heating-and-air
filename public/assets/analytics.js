/*
 * Site analytics (Google Analytics 4).
 *
 * GA4 property "Steve's Air Conditioning & Heating", stream "Steve's Website" (G-DDQK4ZZJT0).
 * Runs only on the hosts in LIVE_HOSTS; anywhere else no Google script loads.
 *
 * Events sent (see GA4 > Reports > Engagement > Events):
 *   call_click     tap on any tel: link; params: button (where it was), page_path
 *   photo_click    tap on any link to /diagnose/ ("Send a Pic or Video")
 *   email_click    tap on any mailto: link
 *   generate_lead  a form was sent successfully; param form = quote | photo_video | chat
 *
 * Mark call_click and generate_lead as "key events" in GA4 to count them as conversions.
 * To label a specific button, add data-track="name" to it; otherwise the location is worked out
 * from where the button sits (header, hero, footer, chat, or the nearest section id/class).
 */
(function () {
  var GA_ID = 'G-DDQK4ZZJT0';
  // Only the live site counts. Preview links, localhost and vercel dev stay out of Steve's numbers.
  var LIVE_HOSTS = ['steves-heating-and-air.vercel.app', 'stevesairconditioningandheating.com', 'www.stevesairconditioningandheating.com'];
  if (!GA_ID || LIVE_HOSTS.indexOf(location.hostname) === -1) { window.steveTrack = function () {}; return; }

  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(GA_ID);
  document.head.appendChild(s);

  window.dataLayer = window.dataLayer || [];
  function gtag() { window.dataLayer.push(arguments); }
  window.gtag = window.gtag || gtag;
  gtag('js', new Date());
  gtag('config', GA_ID);

  function track(name, params) {
    var p = params || {};
    p.page_path = location.pathname;
    try { window.gtag('event', name, p); } catch (e) { /* never break the page */ }
  }
  window.steveTrack = track;

  function where(el) {
    var tagged = el.closest('[data-track]');
    if (tagged) return tagged.getAttribute('data-track');
    if (el.closest('header, nav, .nav, .hdr, .topbar')) return 'header';
    if (el.closest('footer')) return 'footer';
    if (el.closest('.hero, .h-content, .ha-ctas, [class*="hero"]')) return 'hero';
    if (el.closest('[class*="cb-"], [id*="chat"]')) return 'chat';
    if (el.closest('[class*="float"], [class*="fab"], [class*="sticky"]')) return 'floating';
    var sec = el.closest('section[id], div[id]');
    if (sec) return sec.id;
    var cls = (el.closest('section') || el).className;
    return (typeof cls === 'string' && cls.split(' ')[0]) || 'page';
  }

  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (href.indexOf('tel:') === 0) track('call_click', { button: where(a) });
    else if (href.indexOf('mailto:') === 0) track('email_click', { button: where(a) });
    else if (/^\/diagnose\/?(\?|#|$)/.test(href)) track('photo_click', { button: where(a) });
  }, true);

  // Count successful form sends without touching each form's code.
  if (window.fetch) {
    var origFetch = window.fetch;
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var p = origFetch.apply(this, arguments);
      var form = /\/api\/quote\b/.test(url) ? 'quote' : /\/api\/diagnose\b/.test(url) ? 'photo_video' : null;
      if (form) p.then(function (r) { if (r.ok) track('generate_lead', { form: form }); }, function () {});
      return p;
    };
  }
})();
