// Family ski trip – Strava helper (Cloudflare Worker)
// Keeps each person's Strava sign-in safely on Cloudflare and hands the app
// daily ski totals only (distance, top speed, vertical, runs) – never routes or locations.
//
// Settings it needs (Worker → Settings → Variables and Secrets):
//   STRAVA_CLIENT_ID      (text)    from strava.com/settings/api
//   STRAVA_CLIENT_SECRET  (secret)  from strava.com/settings/api
//   APP_URL               (text)    https://iand74.github.io/family-ski-trip/
// and a KV namespace bound with the variable name SKI.

const SPORTS = ['AlpineSki', 'Snowboard'];
const STATS_TTL = 180; // seconds between fresh Strava checks

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = {
      'Access-Control-Allow-Origin': new URL(env.APP_URL).origin,
      'Access-Control-Allow-Methods': 'GET,OPTIONS',
      'Access-Control-Allow-Headers': 'content-type',
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    try {
      if (url.pathname === '/connect') return connect(url, env);
      if (url.pathname === '/callback') return await callback(url, env);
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
  if (!fresh) {
    const c = await env.SKI.get('stats', 'json');
    if (c && Date.now() - c.t < STATS_TTL * 1000) return c;
  }
  const since = Math.floor(Date.now() / 1000) - 45 * 86400;
  const people = [];
  for (let p = 0; p < 4; p++) {
    const t = await token(p, env);
    if (!t) { people.push({ connected: false }); continue; }
    if (t.broken) { people.push({ connected: false, expired: true }); continue; }
    const r = await fetch(`https://www.strava.com/api/v3/athlete/activities?after=${since}&per_page=60`,
      { headers: { Authorization: 'Bearer ' + t.access } });
    if (!r.ok) { people.push({ connected: true, error: r.status }); continue; }
    const acts = (await r.json()).filter(a => SPORTS.includes(a.sport_type || a.type));
    const days = {};
    for (const a of acts) {
      const s = await activity(a, t.access, env);
      const d = days[s.date] || (days[s.date] = { km: 0, vert: 0, runs: 0, top: 0, n: 0 });
      d.km += s.km; d.vert += s.vert; d.runs += s.runs; d.top = Math.max(d.top, s.top); d.n++;
    }
    for (const d of Object.values(days)) { d.km = Math.round(d.km * 10) / 10; d.vert = Math.round(d.vert); d.top = Math.round(d.top); }
    people.push({ connected: true, days });
  }
  const out = { t: Date.now(), people };
  await env.SKI.put('stats', JSON.stringify(out));
  return out;
}

// Works out downhill-only distance, vertical drop and number of runs from the
// activity's distance + altitude streams, so chairlift rides are left out.
async function activity(a, access, env) {
  const key = 'act:' + a.id + ':' + Math.round(a.distance);
  const cached = await env.SKI.get(key, 'json');
  if (cached) return cached;
  const base = {
    date: (a.start_date_local || a.start_date).slice(0, 10),
    top: (a.max_speed || 0) * 3.6, km: 0, vert: 0, runs: 0,
  };
  const r = await fetch(`https://www.strava.com/api/v3/activities/${a.id}/streams?keys=distance,altitude&key_by_type=true`,
    { headers: { Authorization: 'Bearer ' + access } });
  if (r.ok) {
    const s = await r.json();
    const dist = s.distance && s.distance.data, alt = s.altitude && s.altitude.data;
    if (dist && alt && alt.length > 10) {
      const w = 5, sm = alt.map((_, i) => {
        let t = 0, n = 0;
        for (let j = Math.max(0, i - w); j <= Math.min(alt.length - 1, i + w); j++) { t += alt[j]; n++; }
        return t / n;
      });
      let down = 0, vert = 0, runs = 0, going = 'up', peak = sm[0], low = sm[0];
      for (let i = 1; i < sm.length; i++) {
        if (sm[i] < sm[i - 1] - 0.05) down += Math.max(0, dist[i] - dist[i - 1]);
        if (going === 'up') {
          if (sm[i] > peak) peak = sm[i];
          if (sm[i] < peak - 40) { going = 'down'; low = sm[i]; runs++; }
        } else {
          if (sm[i] < low) low = sm[i];
          if (sm[i] > low + 30) { vert += peak - low; going = 'up'; peak = sm[i]; }
        }
      }
      if (going === 'down') vert += peak - low;
      base.km = down / 1000; base.vert = vert; base.runs = runs;
    } else base.km = a.distance / 1000;
  } else base.km = a.distance / 1000;
  await env.SKI.put(key, JSON.stringify(base), { expirationTtl: 60 * 86400 });
  return base;
}
