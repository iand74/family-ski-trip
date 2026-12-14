// Family ski trip – Strava helper (Cloudflare Worker)
// Keeps each person's Strava sign-in safely on Cloudflare and hands the app
// daily ski totals (distance, top speed, vertical, runs). GPS tracks for the ski diary
// map are only handed out to a phone that knows the TRACK_KEY secret (Ian's).
//
// Settings it needs (Worker → Settings → Variables and Secrets):
//   STRAVA_CLIENT_ID      (text)    from strava.com/settings/api
//   STRAVA_CLIENT_SECRET  (secret)  from strava.com/settings/api
//   APP_URL               (text)    https://iand74.github.io/family-ski-trip/
//   TRACK_KEY             (secret)  any long password you make up – Ian types it once in the app
//                                   to update the ski diary map. Without it, no GPS tracks are given out.
// and a KV namespace bound with the variable name SKI.

const SPORTS = ['AlpineSki', 'Snowboard'];
const STATS_TTL = 600;  // seconds between automatic Strava checks (keeps well inside Strava's limits)
const FRESH_MIN = 60;   // a manual Refresh can't hit Strava more than once a minute

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = {
      'Access-Control-Allow-Origin': new URL(env.APP_URL).origin,
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'content-type,x-key',
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    try {
      if (url.pathname === '/connect') return connect(url, env);
      if (url.pathname === '/callback') return await callback(url, env);
      if (url.pathname === '/food') return await food(url, cors);
      if (url.pathname === '/streams') return await streams(url, env, cors, req);
      if (url.pathname === '/save' && req.method === 'POST') return json(await saveAct(await req.json(), env), cors);
      if (url.pathname === '/stats') {
        const fresh = url.searchParams.get('fresh') === '1';
        return json(await stats(env, fresh), cors);
      }
      return new Response('Family ski trip Strava helper is running.', { headers: cors });
    } catch (e) {
      return json({ error: String(e && e.message || e) }, cors, 500);
    }
  },
};

const json = (o, h = {}, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...h } });

async function sign(text, env) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.STRAVA_CLIENT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text));
  return [...new Uint8Array(sig)].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function connect(url, env) {
  const p = url.searchParams.get('p');
  if (!/^[0-3]$/.test(p || '')) return new Response('Unknown family member', { status: 400 });
  const state = p + '.' + await sign(p, env);
  const q = new URLSearchParams({
    client_id: env.STRAVA_CLIENT_ID, response_type: 'code', approval_prompt: 'auto',
    redirect_uri: url.origin + '/callback', scope: 'read,activity:read_all', state,
  });
  return Response.redirect('https://www.strava.com/oauth/authorize?' + q, 302);
}

async function callback(url, env) {
  const back = s => Response.redirect(env.APP_URL + '?strava=' + s + '#battle', 302);
  const [p, sig] = (url.searchParams.get('state') || '').split('.');
  if (!/^[0-3]$/.test(p || '') || sig !== await sign(p, env)) return back('error');
  if (url.searchParams.get('error') || !url.searchParams.get('code')) return back('denied');
  if (!(url.searchParams.get('scope') || '').includes('activity:read')) return back('noactivity');
  const r = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.STRAVA_CLIENT_ID, client_secret: env.STRAVA_CLIENT_SECRET,
      code: url.searchParams.get('code'), grant_type: 'authorization_code',
    }),
  });
  if (!r.ok) return back('error');
  const t = await r.json();
  await env.SKI.put('tok:' + p, JSON.stringify({
    refresh: t.refresh_token, access: t.access_token, exp: t.expires_at,
    name: (t.athlete && t.athlete.firstname) || '', athlete: t.athlete && t.athlete.id,
  }));
  await env.SKI.delete('stats');
  return back('ok');
}

async function token(p, env) {
  const raw = await env.SKI.get('tok:' + p);
  if (!raw) return null;
  const t = JSON.parse(raw);
  if (t.exp - 300 > Date.now() / 1000) return t;
  const r = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.STRAVA_CLIENT_ID, client_secret: env.STRAVA_CLIENT_SECRET,
      grant_type: 'refresh_token', refresh_token: t.refresh,
    }),
  });
  if (!r.ok) return { ...t, broken: true };
  const n = await r.json();
  const u = { ...t, refresh: n.refresh_token, access: n.access_token, exp: n.expires_at };
  await env.SKI.put('tok:' + p, JSON.stringify(u));
  return u;
}

async function stats(env, fresh) {
  const c = await env.SKI.get('stats', 'json');
  if (c && Date.now() - c.t < (fresh ? FRESH_MIN : STATS_TTL) * 1000) return c;
  const since = Math.floor(Date.now() / 1000) - 45 * 86400;
  const pending = [];
  const people = [];
  for (let p = 0; p < 4; p++) {
    const t = await token(p, env);
    if (!t) { people.push({ connected: false }); continue; }
    if (t.broken) { people.push({ connected: false, expired: true }); continue; }
    const r = await fetch(`https://www.strava.com/api/v3/athlete/activities?after=${since}&per_page=40`,
      { headers: { Authorization: 'Bearer ' + t.access } });
    if (!r.ok) { people.push({ connected: true, error: r.status }); continue; }
    const acts = (await r.json()).filter(a => SPORTS.includes(a.sport_type || a.type));
    const days = {};
    for (const a of acts) {
      const s = await activity(a, env);
      if (s.pending) pending.push({ p, id: String(a.id), dist: Math.round(a.distance) });
      const d = days[s.date] || (days[s.date] = { km: 0, vert: 0, runs: 0, top: 0, n: 0, ids: [] });
      d.ids.push(String(a.id));
      d.km += s.km; d.vert += s.vert; d.runs += s.runs; d.top = Math.max(d.top, s.top); d.n++;
    }
    for (const d of Object.values(days)) { d.km = Math.round(d.km * 10) / 10; d.vert = Math.round(d.vert); d.top = Math.round(d.top); }
    people.push({ connected: true, days });
  }
  const out = { t: Date.now(), people, pending };
  await env.SKI.put('stats', JSON.stringify(out));
  return out;
}

// Downhill-only distance, vertical and runs are worked out on the family's phones
// (it's too much number-crunching for Cloudflare's free plan), then saved here.
async function activity(a, env) {
  const key = 'act:' + a.id + ':' + Math.round(a.distance);
  const base = {
    date: (a.start_date_local || a.start_date).slice(0, 10),
    top: (a.max_speed || 0) * 3.6, km: 0, vert: 0, runs: 0,
  };
  const done = await env.SKI.get(key, 'json');
  if (done) return { ...base, km: done.km, vert: done.vert, runs: done.runs, pending: false };
  return { ...base, pending: true };
}

// Hands a phone the distance + altitude readings for one activity. GPS positions
// (latlng, for the ski diary map) only with the right TRACK_KEY.
async function streams(url, env, cors, req) {
  const p = url.searchParams.get('p'), id = url.searchParams.get('id');
  if (!/^[0-3]$/.test(p || '') || !/^\d{1,20}$/.test(id || '')) return json({ error: 'bad request' }, cors, 400);
  const keys = (url.searchParams.get('keys') || 'distance,altitude').split(',').filter(k => ['distance', 'altitude', 'latlng'].includes(k));
  if (!keys.length) keys.push('distance', 'altitude');
  if (keys.includes('latlng')) {
    if (!env.TRACK_KEY) return json({ error: 'no track key set' }, cors, 403);
    if ((req.headers.get('x-key') || '') !== env.TRACK_KEY) return json({ error: 'wrong track key' }, cors, 403);
  }
  const t = await token(p, env);
  if (!t || t.broken) return json({ error: 'not connected' }, cors, 404);
  const r = await fetch(`https://www.strava.com/api/v3/activities/${id}/streams?keys=${keys.join(',')}&key_by_type=true`,
    { headers: { Authorization: 'Bearer ' + t.access } });
  return new Response(r.body, { status: r.status, headers: { 'content-type': 'application/json', ...cors } });
}

async function saveAct(b, env) {
  const id = String(b && b.id || ''), dist = Math.round(+b.dist);
  const km = +b.km, vert = +b.vert, runs = +b.runs;
  if (!/^\d{1,20}$/.test(id) || !(dist >= 0) || !(km >= 0 && km < 400) || !(vert >= 0 && vert < 40000) || !(runs >= 0 && runs < 300))
    return { ok: false };
  await env.SKI.put('act:' + id + ':' + dist, JSON.stringify({ km, vert, runs }), { expirationTtl: 60 * 86400 });
  await env.SKI.delete('stats');
  return { ok: true };
}

// Food nearby: asks OpenStreetMap's Overpass servers for restaurants, cafés, bars and
// mountain huts around a point, server-to-server (phones' browsers often get blocked).
async function food(url, cors) {
  const lat = +url.searchParams.get('lat'), lon = +url.searchParams.get('lon');
  const r = Math.min(8000, Math.max(500, +url.searchParams.get('r') || 2500));
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) return json({ error: 'bad location' }, cors, 400);
  const q = `[out:json][timeout:20];(nwr["amenity"~"^(restaurant|cafe|fast_food|bar|pub)$"]["name"](around:${r},${lat},${lon});` +
    `nwr["tourism"="alpine_hut"](around:${r},${lat},${lon}););out center tags 80;`;
  const servers = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
  const tried = [];
  for (const s of servers) {
    try {
      const res = await fetch(s, {
        method: 'POST', body: 'data=' + encodeURIComponent(q),
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'FamilySkiTrip/1.0 (iand74.github.io/family-ski-trip)' },
        signal: AbortSignal.timeout(12000),
      });
      if (res.ok) return new Response(res.body, { headers: { 'content-type': 'application/json', ...cors } });
      tried.push(new URL(s).hostname + ' ' + res.status);
    } catch (e) { tried.push(new URL(s).hostname + ' ' + (e && e.name || 'error')); }
  }
  return json({ error: 'all servers busy', tried }, cors, 502);
}
