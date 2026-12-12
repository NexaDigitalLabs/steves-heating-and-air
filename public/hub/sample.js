// Sample data mode for Steve's dashboard (/hub/). Lets Steve and Mandy look
// around before real leads arrive. When it's on, hub.js answers the dashboard's
// data requests from here instead of /api/hub: everything lives in this browser
// tab's memory. Nothing is saved, sent, published or alerted, and every name,
// phone number and job below is made up (555-01xx numbers are reserved for
// fiction, so tapping Call reaches no one).
(function () {
  'use strict';

  const MIN = 60_000, HR = 60 * MIN, DAY = 24 * HR;
  const at = (msAgo) => new Date(Date.now() - msAgo).toISOString();
  const LABELS = { facebook: 'Messenger', instagram: 'Instagram', quote: 'Quote form', photo_video: 'Photo/Video', chat: 'Website chat', hcp: 'Housecall Pro', nextdoor: 'Nextdoor' };

  let nextId = 9100;
  let me = 'You';

  // One lead: c = conversation fields, m = messages [direction, text, msAgo, sent_by]
  function lead(c, m = []) {
    const id = ++nextId;
    const msgs = m.map(([direction, text, ago, sent_by], i) => ({ id: id * 100 + i, direction, text, attachments: [], sent_by: sent_by || null, sent_at: at(ago) }));
    const last = msgs.length ? Math.min(...m.map((x) => x[2])) : c.ago;
    const oldest = msgs.length ? Math.max(...m.map((x) => x[2])) : c.ago;
    const conv = {
      id, channel: c.channel, customer_name: c.name || null, customer_handle: c.handle || null,
      phone: c.phone || null, email: c.email || null, place: c.place || null, summary: c.summary,
      status: c.done ? 'done' : 'new', done_by: c.done || null, done_at: c.done ? at(last) : null,
      can_reply_until: ['facebook', 'instagram'].includes(c.channel) ? new Date(Date.now() - last + (c.windowClosed ? 0 : 7 * DAY)).toISOString() : null,
      last_message_at: at(last), created_at: at(c.created || oldest), details: c.details || null,
    };
    return { conv, msgs };
  }

  const LEADS = [
    lead({ channel: 'instagram', name: 'Jessica Ramirez', handle: 'jess.ramirez.home', place: 'Temecula', summary: 'AC blowing warm air upstairs only. Do you service two-story homes in Redhawk?' }, [
      ['in', 'Hi! Our AC is blowing warm air upstairs only, downstairs is fine. Do you service two-story homes in Redhawk?', 12 * MIN],
    ]),
    lead({ channel: 'quote', name: 'Mark Thompson', phone: '(951) 555-0142', email: 'mark.t@example.com', place: 'Murrieta 92562', summary: 'Quote for a new AC system. 2,100 sq ft, current unit is 18 years old.', ago: 48 * MIN,
      details: { urgency: 'This week', property: 'Single-family home', best_time: 'Afternoons', page: '/services/air-conditioning/' } }, [
      ['in', 'Looking for a quote on a new AC system. House is about 2,100 sq ft and the current unit is 18 years old. Afternoons are best to reach me.', 48 * MIN],
    ]),
    lead({ channel: 'facebook', name: 'Linda Chen', place: 'Menifee', summary: 'Furnace makes a loud bang when it turns on. Is that dangerous?' }, [
      ['in', 'Hello, our furnace makes a loud bang every time it turns on. Is that dangerous? Should we stop using it?', 2 * HR + 5 * MIN],
      ['in', 'We are in Menifee near Audie Murphy Ranch.', 2 * HR],
    ]),
    lead({ channel: 'photo_video', name: 'Robert Garcia', phone: '(951) 555-0178', email: 'rgarcia@example.com', place: 'Lake Elsinore', summary: 'Sent 3 photos: ice on the copper line at the outdoor unit, water pooling.', ago: 3 * HR,
      details: { urgency: 'As soon as possible', media: 'photos', page: '/diagnose/' } }),
    lead({ channel: 'chat', name: 'Karen Wilson', phone: '(951) 555-0115', place: 'Wildomar', summary: 'Asked about a mini-split for her garage gym. Left her number for a call back.', ago: 5 * HR,
      details: { page: '/services/ductless-mini-splits/' } }, [
      ['in', 'Do you install mini splits in garages? I turned mine into a home gym and it gets so hot.', 5 * HR + 4 * MIN],
      ['out', 'Yes, a ductless mini-split is a great fit for a garage gym. Steve can come out and size one for the space. What is a good number to reach you?', 5 * HR + 3 * MIN, 'Website chat'],
      ['in', "951-555-0115, I'm Karen", 5 * HR],
    ]),
    lead({ channel: 'instagram', handle: 'tylerbuildsco', place: 'Canyon Lake', summary: 'Saw the condenser move reel. How much to relocate theirs to the side yard?', done: 'Mandy', created: 1 * DAY + 3 * HR }, [
      ['in', 'Saw your reel on the condenser move. How much would it be to relocate ours to the side yard? We are in Canyon Lake.', 1 * DAY + 3 * HR],
      ['out', 'Thanks for reaching out! It depends on the distance and the line set. Steve can take a look and give you a price on the spot. What is the best number to reach you?', 1 * DAY + 2 * HR, 'Mandy'],
      ['in', 'Perfect, 951-555-0163. Mornings work best.', 1 * DAY + 1 * HR],
      ['out', 'Got it, Steve will call you tomorrow morning.', 1 * DAY, 'Mandy'],
    ]),
    lead({ channel: 'quote', name: 'David Nguyen', phone: '(951) 555-0190', email: 'dnguyen@example.com', place: 'French Valley', summary: 'Upstairs rooms stay hot. Wants an airflow check and duct work.', done: 'Steve', ago: 1 * DAY + 6 * HR,
      details: { urgency: 'Next couple of weeks', property: 'Single-family home', best_time: 'Evenings', page: '/services/ductwork/' } }),
    lead({ channel: 'facebook', name: 'Maria Lopez', place: 'Sun City', summary: 'Thanked Steve for the AC repair. Wants to book a fall tune-up.', done: 'Mandy', windowClosed: true, created: 9 * DAY }, [
      ['in', 'Thank you so much for fixing our AC last week! Can we get on the list for a fall tune-up?', 9 * DAY],
      ['out', 'So glad it is running well! Yes, we will call you to set up the tune-up.', 9 * DAY - 2 * HR, 'Mandy'],
    ]),
    lead({ channel: 'chat', name: 'Brian Foster', phone: '(951) 555-0127', place: 'Perris', summary: 'Asked about a water heater (not a service we offer). Booked an AC tune-up instead.', done: 'Steve', ago: 4 * DAY }),
    lead({ channel: 'photo_video', name: 'Stephanie Adams', phone: '(951) 555-0154', email: 'sadams@example.com', place: 'Winchester', summary: 'Sent a video: furnace turns on and off every few minutes.', done: 'Steve', ago: 5 * DAY,
      details: { urgency: 'This week', media: 'video', page: '/services/furnaces/' } }),
  ];

  // A lead Mandy can make "arrive" while showing someone how it works.
  const ARRIVALS = [
    { channel: 'instagram', name: 'Ashley Brooks', handle: 'ashleyb.temecula', place: 'Temecula', summary: 'Thermostat screen is blank and the AC will not turn on.', text: 'Hi, our thermostat screen went blank and the AC won\'t turn on at all. Can someone come take a look?' },
    { channel: 'quote', name: 'Kevin Patel', phone: '(951) 555-0136', email: 'kpatel@example.com', place: 'Murrieta 92563', summary: 'Quote for a heat pump to replace an old gas furnace and AC.', details: { urgency: 'This month', property: 'Single-family home', best_time: 'Mornings', page: '/services/heat-pumps/' } },
    { channel: 'facebook', name: 'Rachel Kim', place: 'Lake Elsinore', summary: 'AC is making a buzzing noise outside but the fan is not spinning.', text: 'Our outside AC unit is buzzing but the fan isn\'t spinning. Is this something you can fix today or tomorrow?' },
    { channel: 'photo_video', name: 'James Rivera', phone: '(951) 555-0181', email: 'jrivera@example.com', place: 'Menifee', summary: 'Sent 2 photos of the furnace with an error light blinking.', details: { urgency: 'As soon as possible', media: 'photos', page: '/diagnose/' } },
  ];
  let arrival = 0;

  const IMG = (f) => '/images/' + f;
  const JOBS = [
    { id: 9501, slug: null, service: 'Air Conditioning', city: 'Temecula', title: 'New AC Condenser Install, Temecula', status: 'waiting', taken: 2 * DAY,
      photos: [IMG('ac-service.jpg'), IMG('heat-pump.png')], cover_index: 0,
      social_caption: 'Out with the old, in with the new! 🔥➡️❄️ Fresh condenser install in Temecula today. Stay cool this summer! #TemeculaHVAC #StevesAC',
      write_up: 'This Temecula homeowner\'s 20-year-old condenser was struggling to keep up with the summer heat. We replaced it with a new high-efficiency unit, set it on a fresh pad, and tested the whole system before we left.\n\nThe house now cools evenly and the family should see lower power bills.' },
    { id: 9502, slug: null, service: 'Ductless Mini-Splits', city: 'Murrieta', title: 'Ductless Mini-Split for a Bonus Room, Murrieta', status: 'waiting', taken: 4 * DAY,
      photos: [IMG('mini-split.png')], cover_index: 0,
      social_caption: 'Bonus room too hot? A ductless mini-split fixes that. Installed this one in Murrieta this week. 💨',
      write_up: 'The bonus room over this Murrieta garage was always the hottest room in the house. Instead of adding ductwork, we installed a ductless mini-split so the room has its own quiet heating and cooling.' },
    { id: 9503, slug: null, service: 'Furnaces', city: null, title: 'Furnace Replacement', status: 'waiting', taken: 6 * DAY,
      photos: [IMG('furnace.png'), IMG('ductwork-airflow.png')], cover_index: 0,
      social_caption: 'New furnace just in time for the cold nights! 🔥 #HVAC #NewFurnace',
      write_up: 'We replaced an old furnace that was short-cycling and making noise with a new, efficient model, and checked the duct connections while we were there.' },
    { id: 9504, slug: null, service: 'Condenser Relocation', city: 'Menifee', title: 'Condenser Relocation to the Side Yard, Menifee', status: 'approved', taken: 11 * DAY,
      photos: [IMG('condenser-relocation.png')], cover_index: 0, decided_by: 'Steve', decided: 9 * DAY,
      social_caption: 'Moved this condenser to the side yard to make room for a new patio. 👍',
      write_up: 'These Menifee homeowners were adding a patio and needed the AC condenser out of the way. We moved it to the side yard on a new pad and extended the line set.' },
    { id: 9505, slug: null, service: 'Drain Cleaning', city: 'Perris', title: 'AC Drain Line Clearing, Perris', status: 'skipped', taken: 14 * DAY,
      photos: [IMG('drain-cleaning.png')], cover_index: 0, decided_by: 'Mandy', decided: 12 * DAY,
      social_caption: 'Clogged drain line = water where you don\'t want it. Cleared this one out in Perris.',
      write_up: 'A clogged condensate drain line was backing up water near the indoor unit. We cleared it and checked the pan.' },
  ].map((j) => ({
    id: j.id, slug: null, service: j.service, city: j.city, title: j.title, social_caption: j.social_caption, write_up: j.write_up,
    photos: j.photos, thumbs: j.photos, video_url: null, cover_index: j.cover_index, taken_at: at(j.taken), status: j.status,
    decided_by: j.decided_by || null, decided_at: j.decided ? at(j.decided) : null, published_at: null, created_at: at(j.taken),
  }));
  const CITIES = {
    main: ['Murrieta', 'Temecula', 'Wildomar', 'Lake Elsinore', 'Menifee', 'Canyon Lake', 'Sun City', 'Winchester', 'French Valley', 'Perris'],
    more: ['Aguanga', 'Anza', 'Corona', 'Fallbrook', 'Hemet', 'Homeland', 'Moreno Valley', 'Rainbow', 'Riverside', 'Romoland', 'San Bernardino'],
  };

  const copy = (x) => JSON.parse(JSON.stringify(x));
  const find = (id) => LEADS.find((l) => l.conv.id === Number(id));
  const sixPmYesterday = () => {
    const h = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Los_Angeles' }).format(new Date()));
    return Date.now() - (h + 6) * HR;
  };

  function feed() {
    const convs = LEADS.map((l) => l.conv).sort((a, b) => new Date(b.last_message_at) - new Date(a.last_message_at));
    const since = (ms) => convs.filter((c) => new Date(c.created_at).getTime() >= ms).length;
    const waiting = JOBS.filter((j) => j.status === 'waiting');
    const count = (ch) => convs.filter((c) => c.channel === ch).length;
    return {
      me: { name: me },
      stats: {
        newThisWeek: since(Date.now() - 7 * DAY), lastWeek: 6, waiting: convs.filter((c) => c.status === 'new').length,
        sinceNight: since(sixPmYesterday()),
        googleCalls7: 14,
        reviews: { count: 844, rating: 5.0, newThisWeek: 3 },
        websiteVisitors: { n: 312, prev: 280, topPage: 'Home page' },
        websiteQueue: { count: waiting.length, items: waiting.slice(0, 3).map((j) => ({ id: j.id, label: [j.service, j.city].filter(Boolean).join(', '), photo: j.photos[j.cover_index] || j.photos[0] })) },
        sources30: [
          { name: 'Google calls', n: 58 },
          { name: 'Website', n: 9 + count('quote') + count('photo_video') + count('chat') },
          { name: 'Instagram', n: 3 + count('instagram') },
          { name: 'Messenger', n: 2 + count('facebook') },
        ],
      },
      labels: LABELS,
      conversations: copy(convs),
    };
  }

  function website() {
    const kw = [['steve\'s air conditioning', 64], ['hvac murrieta', 41], ['ac repair murrieta', 33], ['air conditioning repair near me', 27], ['furnace repair temecula', 18], ['hvac company near me', 16]];
    const under = ['mini split install murrieta', 'ac tune up menifee', 'condenser relocation'];
    const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1);
    return {
      google: { calls: { now: 58, before: 49 }, websiteClicks: { now: 37, before: 31 }, directions: { now: 6, before: 8 }, views: { now: 4210, before: 3890 }, throughDay: at(2 * DAY).slice(0, 10), hasData: true },
      reviews: { count: 844, rating: 5.0 },
      keywords: { month: d.toISOString().slice(0, 10), list: [...kw.map(([term, count]) => ({ term, count, under: null })), ...under.map((term) => ({ term, count: null, under: 15 }))] },
      siteLeads: {
        total: 14,
        bySource: [{ name: 'quote', n: 7 }, { name: 'chat', n: 4 }, { name: 'photo_video', n: 3 }],
        byPage: [{ name: '/', n: 5 }, { name: '/services/air-conditioning/', n: 4 }, { name: '/diagnose/', n: 3 }, { name: '/temecula/', n: 2 }],
      },
    };
  }

  function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

  // Answers the same actions as /api/hub. Returns undefined for actions that
  // should still go to the server (alert settings, sign out).
  async function handle(a, opts = {}) {
    const body = opts.body || {};
    const q = opts.query || {};
    switch (a) {
      case 'feed': return feed();
      case 'thread': {
        const l = find(q.id);
        if (!l) throw new Error('Not found');
        return { conversation: copy(l.conv), messages: copy(l.msgs) };
      }
      case 'reply': {
        const l = find(body.id);
        const text = String(body.text || '').trim().slice(0, 1000);
        if (!l || !text) throw new Error('Type a message first.');
        await wait(500); // feels like sending
        const now = new Date().toISOString();
        l.msgs.push({ id: Date.now(), direction: 'out', text, attachments: [], sent_by: me, sent_at: now });
        Object.assign(l.conv, { status: 'done', done_by: me, done_at: now, last_message_at: now, summary: l.conv.summary });
        window.HubSample.toast('Sample mode: shown here only, nothing was sent.');
        return { ok: true };
      }
      case 'mark': {
        const l = find(body.id);
        if (l) Object.assign(l.conv, body.done ? { status: 'done', done_by: me, done_at: new Date().toISOString() } : { status: 'new', done_by: null, done_at: null });
        return { ok: true };
      }
      case 'website': return website();
      case 'jobs': return { connected: true, jobs: copy(JOBS), cities: CITIES };
      case 'job-decide': {
        const j = JOBS.find((x) => x.id === Number(body.id));
        if (!j) throw new Error('That job is gone.');
        const status = String(body.status || '');
        if (status === 'approved') {
          if (typeof body.title === 'string' && !body.title.trim()) throw new Error('Give it a page title first.');
          if (typeof body.city === 'string' && !body.city.trim()) throw new Error('Pick the city first.');
        }
        const now = new Date().toISOString();
        Object.assign(j, { status, decided_by: status === 'waiting' ? null : me, decided_at: status === 'waiting' ? null : now });
        for (const k of ['title', 'write_up', 'city']) if (typeof body[k] === 'string') j[k] = body[k].trim() || (k === 'city' ? null : j[k]);
        if (Number.isInteger(body.cover_index)) j.cover_index = body.cover_index;
        return { job: copy(j) };
      }
      default: return undefined;
    }
  }

  // Make a new lead appear, as if a customer just reached out.
  function arrive() {
    const t = ARRIVALS[arrival++ % ARRIVALS.length];
    const l = lead({ ...t, ago: 0 }, t.text ? [['in', t.text, 0]] : []);
    LEADS.push(l);
    return l.conv;
  }

  window.HubSample = {
    handle, arrive,
    setName(n) { if (n) me = n; },
    toast() {}, // hub.js replaces this with its own toast
  };
})();
