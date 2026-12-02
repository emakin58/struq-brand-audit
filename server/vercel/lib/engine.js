/* =====================================================================
   Struq Brand Audit: online engine (Cloudflare Worker)
   ---------------------------------------------------------------------
   Lets the brand audit run from any host (or no host at all) as long as
   there is internet. The visitor's browser does the brand analysis; this
   Worker does the three jobs a browser can't:
     POST /site    fetch the brand's public website + its stylesheets safely
     POST /finish  optional AI review (Anthropic), lead email and lead log
     GET  /health  quick check that the Worker is live
   Secrets and settings (Cloudflare dashboard > Worker > Settings > Variables):
     ALLOWED_ORIGINS   comma list, e.g. https://struqstudio.com,https://www.struqstudio.com
                       ("*" allows any site; fine while testing)
     ANTHROPIC_API_KEY optional, turns on the AI review          (secret)
     ANTHROPIC_MODEL   optional, default claude-sonnet-5-5
     RESEND_API_KEY    optional, emails each lead via resend.com (secret)
     NOTIFY_EMAIL      where lead emails go, e.g. hello@struqstudio.com
     FROM_EMAIL        sender on a domain verified in Resend, e.g. audit@struqstudio.com
     AUDITS_PER_HOUR   optional, default 20 per visitor (only audits that produce a report count)
     AI_REVIEWS_PER_HOUR optional, default 5 per visitor
     BRANDFETCH_API_KEY optional, adds Brandfetch's brand colours as a source   (secret)
   Optional KV namespace bindings: RATE (rate limit), LEADS (lead log).
   ===================================================================== */

const UA = 'Mozilla/5.0 (compatible; StruqBrandAudit/1.0; +https://struqstudio.com)';
const LIBS = /(fontawesome|font-awesome|bootstrap|animate|swiper|slick|aos|owl|magnific|metismenu|odometer|icomoon|unicons|bootstrap-icons|jquery-ui|normalize)/i;
const WIDGETS = /(cookiebot|onetrust|cookielaw|cookieyes|cookie-?consent|iubenda|termly|osano|intercom|tawk\.to|crisp\.chat|zendesk|zdassets|hubspot|hs-scripts|livechat|tidio|drift\.com|recaptcha|gstatic\.com|googletagmanager|google-analytics|doubleclick|facebook\.net|hotjar|clarity\.ms|addtoany|sharethis|disqus|trustpilot|elfsight|calendly)/i;
const memRate = new Map();   // fallback rate limit when no RATE KV is bound (per Worker instance)

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    const cors = corsHeaders(origin, env);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);
    try {
      if (url.pathname.endsWith('/health')) return json({ ok: true, engine: 'struq-worker', ai: !!env.ANTHROPIC_API_KEY }, 200, cors);
      if (request.method !== 'POST') return json({ ok: false, error: 'Send the form to run an audit.' }, 405, cors);
      if (!cors['Access-Control-Allow-Origin']) return json({ ok: false, error: 'This site is not allowed to use the audit engine.' }, 403, cors);
      if (url.pathname.endsWith('/site')) return await site(request, env, cors);
      if (url.pathname.endsWith('/finish')) return await finish(request, env, cors, ctx);
      if (url.pathname.endsWith('/images')) return await images(request, env, cors);
      return json({ ok: false, error: 'Unknown request.' }, 404, cors);
    } catch (e) {
      return json({ ok: false, error: 'Something went wrong on our side. Please try again in a minute.' }, 500, cors);
    }
  }
};

function corsHeaders(origin, env) {
  const allowed = String(env.ALLOWED_ORIGINS || '*').split(',').map(s => s.trim()).filter(Boolean);
  const h = { 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', 'Vary': 'Origin' };
  if (allowed.includes('*')) h['Access-Control-Allow-Origin'] = origin || '*';
  else if (origin && allowed.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}
function json(body, status, cors) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}
async function body(request, max = 9_000_000) {
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > max) throw new Error('too big');
  const t = await request.text();
  if (t.length > max) throw new Error('too big');
  return JSON.parse(t || '{}');
}

/* ------------------------------------------------------------ rate limit */
// record = false only checks the allowance; the audit is counted once it has actually produced a report
async function limited(request, env, kind = 'r', record = true) {
  const ip = request.headers.get('CF-Connecting-IP') || String(request.headers.get('X-Forwarded-For') || 'unknown').split(',')[0].trim();
  const key = kind + ':' + (await sha(ip));
  const max = kind === 'f' ? Number(env.AI_REVIEWS_PER_HOUR || 5) : Number(env.AUDITS_PER_HOUR || 20);
  const now = Date.now();
  let times = [];
  if (env.RATE) { try { times = JSON.parse((await env.RATE.get(key)) || '[]'); } catch (e) { times = []; } }
  else times = memRate.get(key) || [];
  times = times.filter(t => t > now - 3600_000);
  if (times.length >= max) return max;
  if (!record) return 0;
  times.push(now);
  if (env.RATE) await env.RATE.put(key, JSON.stringify(times), { expirationTtl: 3700 });
  else memRate.set(key, times);
  return 0;
}
async function sha(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/* ------------------------------------------------------- safe fetching */
function publicUrl(u) {
  let p; try { p = new URL(u); } catch (e) { return null; }
  if (!/^https?:$/.test(p.protocol)) return null;
  if (p.port && !['80', '443'].includes(p.port)) return null;
  if (p.username || p.password) return null;
  const h = p.hostname.toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h)) return null;                         // names only: no bare IPs, no single-label hosts
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|example)$/.test(h)) return null;
  return p.toString();
}
async function fetchPublic(u, maxBytes, timeoutMs, accept) {
  let url = publicUrl(u), status = 0;
  for (let hop = 0; hop < 5 && url; hop++) {
    const t0 = Date.now();
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
    let r;
    try {
      r = await fetch(url, { redirect: 'manual', signal: ctl.signal, headers: { 'User-Agent': UA, 'Accept': accept || 'text/html,application/xhtml+xml,text/css,image/*;q=0.9,*/*;q=0.5', 'Accept-Language': 'en' } });
    } catch (e) { clearTimeout(timer); return { status: 0, url, neterr: true }; }
    status = r.status;
    if (status >= 300 && status < 400 && r.headers.get('Location')) {
      clearTimeout(timer);
      url = publicUrl(new URL(r.headers.get('Location'), url).toString());
      continue;
    }
    if (status < 200 || status >= 400) { clearTimeout(timer); return { status, url }; }
    const type = r.headers.get('Content-Type') || '';
    const reader = r.body.getReader(); const chunks = []; let n = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.length; chunks.push(value);
        if (n > maxBytes) { try { await reader.cancel(); } catch (e) {} break; }
      }
    } catch (e) { clearTimeout(timer); return { status: 0, url }; }
    clearTimeout(timer);
    const buf = new Uint8Array(Math.min(n, maxBytes)); let o = 0;
    for (const c of chunks) { const take = Math.min(c.length, buf.length - o); if (take <= 0) break; buf.set(c.subarray(0, take), o); o += take; }
    return { status, url, type, bytes: buf, ms: Date.now() - t0 };
  }
  return { status, url };
}
const dec = b => new TextDecoder('utf-8', { fatal: false }).decode(b);
function b64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }

/* --------------------------------------------------------------- /site */
async function site(request, env, cors) {
  const q = await body(request, 20_000);
  if (q.company_site) return json({ ok: false, error: 'Something went wrong. Please try again.' }, 400, cors);   // honeypot
  let raw = String(q.url || '').trim();
  if (!raw) return json({ ok: false, error: 'Add the brand\'s website address, for example yourbrand.com.' }, 422, cors);
  if (!/^https?:\/\//i.test(raw)) raw = 'https://' + raw;
  if (!publicUrl(raw)) return json({ ok: false, error: 'That website address doesn\'t look right. Try something like yourbrand.com.' }, 422, cors);
  const hit = await limited(request, env, 'r', false);
  if (hit) return json({ ok: false, error: `You've run ${hit} audits in the last hour. Please try again a little later.` }, 429, cors);

  const asked = new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
  let page = await fetchPublic(raw, 3_000_000, 12000);
  if (!page.bytes && raw.startsWith('https://')) { const p2 = await fetchPublic('http://' + raw.slice(8), 3_000_000, 12000); if (p2.bytes || (p2.status && !page.status)) page = p2; }
  let html = page.bytes ? dec(page.bytes) : '';
  // parking pages and placeholders often bounce visitors on with a tiny script or meta refresh: follow it
  const chain = [page.url || raw];
  for (let hop = 0; hop < 3 && html && html.length < 8000; hop++) {
    const next = softRedirect(html, page.url);
    if (!next || chain.includes(next)) break;
    chain.push(next);
    const p = await fetchPublic(next, 3_000_000, 12000);
    page = p; html = p.bytes ? dec(p.bytes) : '';
    if (p.url && p.url !== next) chain.push(p.url);
  }
  const verdict = await vet(asked, page, html, chain);
  if (verdict) return json({ ok: false, code: verdict.code, error: verdict.error }, 422, cors);
  const finalHost = new URL(page.url).hostname.toLowerCase().replace(/^www\./, '');
  const redirected = baseDomain(finalHost) !== baseDomain(asked) ? { from: asked, to: finalHost } : null;
  // stylesheets: the browser does the real parsing; here we only need their addresses to fetch them
  const sheets = [];
  const linkRe = /<link\b[^>]*>/gi; let m;
  while ((m = linkRe.exec(html))) {
    const tag = m[0];
    if (!/rel\s*=\s*["']?[^"'>]*stylesheet/i.test(tag)) continue;
    const href = (tag.match(/href\s*=\s*["']([^"']+)["']/i) || tag.match(/href\s*=\s*([^\s>]+)/i) || [])[1];
    if (href) { try { sheets.push(new URL(href.replace(/&amp;/g, '&'), page.url).toString()); } catch (e) {} }
  }
  const css = []; let fetched = 0;
  for (const s of [...new Set(sheets)].slice(0, 10)) {
    if (/fonts\.googleapis\.com/i.test(s) || LIBS.test(s) || WIDGETS.test(s)) continue;
    if (fetched >= 6) break;
    const r = await fetchPublic(s, 900_000, 8000, 'text/css,*/*;q=0.1');
    if (r.bytes) { css.push(dec(r.bytes)); fetched++; }
  }
  await limited(request, env, 'r', true);                         // only a real site that we could read counts toward the hourly allowance
  const brand = await brandfetch(env, baseDomain(finalHost));
  return json({ ok: true, url: page.url, ms: page.ms, html, sheets: [...new Set(sheets)], css, redirected, brandfetch: brand }, 200, cors);
}

/* ---------------------------------------------------------- Brandfetch */
// Brandfetch keeps curated brand data (colours, fonts) for many companies. Used only when a key is set,
// once per real audit, and cached per domain so repeat audits don't spend the quota.
const bfCache = new Map();
async function brandfetch(env, domain) {
  if (!env.BRANDFETCH_API_KEY || !domain) return null;
  const hit = bfCache.get(domain);
  if (hit && hit.t > Date.now() - 86400_000) return hit.v;
  let v = null;
  try {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 5000);
    const r = await fetch('https://api.brandfetch.io/v2/brands/domain/' + encodeURIComponent(domain), { signal: ctl.signal, headers: { Authorization: 'Bearer ' + env.BRANDFETCH_API_KEY, Accept: 'application/json' } });
    clearTimeout(timer);
    if (r.ok) {
      const j = await r.json();
      const colors = (Array.isArray(j.colors) ? j.colors : []).map(c => ({ hex: String(c.hex || '').toUpperCase(), type: String(c.type || '') })).filter(c => /^#[0-9A-F]{6}$/.test(c.hex)).slice(0, 12);
      const fonts = (Array.isArray(j.fonts) ? j.fonts : []).map(f => ({ name: String(f.name || '').slice(0, 40), type: String(f.type || '') })).filter(f => f.name).slice(0, 4);
      v = { name: String(j.name || '').slice(0, 60), colors, fonts };
    } else if (r.status === 404) v = { name: '', colors: [], fonts: [] };   // Brandfetch doesn't know this brand
  } catch (e) { v = null; }
  if (v) bfCache.set(domain, { t: Date.now(), v });
  return v;
}

/* -------------------------------------------------------------- /images */
// The brand's graphics (shapes, icons, logo files) carry colour the code never mentions.
// Fetch the main images on the page so the visitor's browser can read their colours.
async function images(request, env, cors) {
  const q = await body(request, 30_000);
  const list = [...new Set((Array.isArray(q.urls) ? q.urls : []).map(String))].filter(u => publicUrl(u)).slice(0, 12);
  const out = []; let total = 0;
  await Promise.all(list.map(async (u) => {
    const r = await fetchPublic(u, 700_000, 6000, 'image/avif,image/webp,image/svg+xml,image/png,image/jpeg,image/*;q=0.8');
    if (!r.bytes || r.bytes.length >= 700_000) return;
    const t = String(r.type || '').split(';')[0].trim().toLowerCase();
    if (!/^image\/(png|jpe?g|webp|gif|svg\+xml|avif)$/.test(t)) return;
    if (total + r.bytes.length > 4_000_000) return;
    total += r.bytes.length;
    out.push({ url: u, type: t, data: b64(r.bytes) });
  }));
  return json({ ok: true, images: out }, 200, cors);
}

/* ------------------------------------------------- is this a real brand site? */
// Domains for sale, parked domains and placeholder pages are not brands. Spot them before any audit runs.
const PARKED_HOSTS = /(^|\.)(sedoparking\.com|sedo\.com|afternic\.com|dan\.com|hugedomains\.com|bodis\.com|parkingcrew\.net|above\.com|undeveloped\.com|uniregistry\.com|buydomains\.com|brandbucket\.com|squadhelp\.com|atom\.com|efty\.com|epik\.com|domainmarket\.com|parklogic\.com|domainnamesales\.com|sav\.com|namebright\.com|perfectdomain\.com|domainagents\.com|huge\.domains|parked\.com|parkingpage\.namecheap\.com|smartname\.com|voodoo\.com|domainlore\.com|searchvity\.com|rookmedia\.net|trafficz\.com|fabulous\.com|domaincntrol\.com|parklogic\.com)$/i;
const PARKED_URL = /forsale\.godaddy\.com|godaddy\.com\/forsale|[?&](utm_medium=parkedpages|traffic_type=tdfs)|\/lander(\/|\?|$)|domain_name=|\/(buy|for-?sale)-?domain/i;
const PARKED_TEXT = /(this domain (name )?(is|may be) for sale|domain (name )?is for sale|buy (this|the) domain|make an offer on this domain|this domain is parked|parked (free|domain)|domain parking|is parked free|the domain .{0,60} (is|may be) for sale|interested in (buying|purchasing) this domain|this domain has (recently )?been registered|this web page is parked|related searches|sponsored listings|sedoparking|parkingcrew|bodis\.com|domain has expired|this domain (name )?has expired|renew (this|your) domain)/i;
const PLACEHOLDER_TEXT = /(this domain is for use in (illustrative |documentation )?examples|for use in documentation examples|coming soon|under construction|launching soon|site is under maintenance|website is under maintenance|future home of|welcome to nginx|apache2? (ubuntu|debian|http server)? ?default page|it works!|test page for the (apache|nginx)|index of \/|default web site page|this account has been suspended|account suspended|site not found|deployment[_ ]not[_ ]found|there isn't a github pages site here|this shop is (currently )?unavailable|this store does not exist|domain (is )?not connected|isn't connected to a website|no website (is )?(configured|set up)|hosting (has|is) (expired|not set)|web hosting by|cgi-sys\/defaultwebpage|plesk default page|this site can.?t be reached)/i;

function softRedirect(html, base) {
  const m = html.match(/<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["'][^"']*url\s*=\s*['"]?([^"'>\s]+)/i)
    || html.match(/(?:window\.|document\.|top\.|self\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/i)
    || html.match(/location\.(?:replace|assign)\(\s*["']([^"']+)["']/i);
  if (!m) return null;
  try { return publicUrl(new URL(m[1].replace(/&amp;/g, '&'), base).toString()); } catch (e) { return null; }
}
function baseDomain(h) {
  const p = h.split('.');
  if (p.length > 2 && /^(co|com|org|net|gov|edu|ac|or|ne|go|sch|ltd|plc|biz|info|nom|mil)$/.test(p[p.length - 2]) && p[p.length - 1].length === 2) return p.slice(-3).join('.');
  return p.slice(-2).join('.');
}
function visibleText(html) {
  return html.replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ').replace(/&[a-z]+;|&#\d+;/gi, ' ').replace(/\s+/g, ' ').trim();
}
async function dnsLookup(host) {
  // public DNS over HTTPS: tells "this domain doesn't exist" apart from "this site is down"
  const ask = async (type) => {
    try {
      const r = await fetch('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(host) + '&type=' + type, { headers: { Accept: 'application/dns-json' } });
      return r.ok ? await r.json() : null;
    } catch (e) { return null; }
  };
  const a = await ask('A');
  if (!a) return 'unknown';
  if (a.Status === 3) return 'nxdomain';
  if (Array.isArray(a.Answer) && a.Answer.length) return 'ok';
  const aaaa = await ask('AAAA');
  if (aaaa && Array.isArray(aaaa.Answer) && aaaa.Answer.length) return 'ok';
  return 'noaddress';
}
async function vet(asked, page, html, chain) {
  const shown = asked;
  const urls = chain.concat(page.url ? [page.url] : []).filter(Boolean);
  const hosts = urls.map(u => { try { return new URL(u).hostname.toLowerCase(); } catch (e) { return ''; } });
  const forSale = { code: 'parked', error: `${shown} is a parked domain, not a brand website: it only shows a "domain for sale" or holding page. Check the address, or enter the website the brand actually uses.` };
  if (hosts.some(h => PARKED_HOSTS.test(h)) || urls.some(u => PARKED_URL.test(u))) return forSale;

  if (!page.bytes) {
    if ([401, 403, 429, 503].includes(page.status)) return { code: 'blocked', error: 'That website blocks automated checks, so we can\'t scan it. Book a free call and we\'ll audit it by hand.' };
    if (page.status === 404 || page.status === 410) return { code: 'notfound', error: `${shown} answered "page not found". Check the address and try the brand's homepage.` };
    const dns = await dnsLookup(asked);
    if (dns === 'nxdomain') return { code: 'nodomain', error: `${shown} doesn't exist. No one has registered that domain, so there is no brand website to audit. Check the spelling and try again.` };
    if (dns === 'noaddress') return { code: 'nosite', error: `${shown} is registered but has no website connected to it. Check the address, or enter the website the brand actually uses.` };
    if (page.status >= 500) return { code: 'down', error: `${shown} is returning a server error right now (error ${page.status}), so there is nothing to audit. Try again later.` };
    return { code: 'unreachable', error: `We couldn't open ${shown}. The site may be offline or down right now. Check the address and try again.` };
  }
  if (!/html/i.test(page.type || '') && !/<html|<body|<head/i.test(html)) return { code: 'nothtml', error: `${shown} doesn't serve a web page we can read. Enter the brand's homepage address.` };

  const text = visibleText(html), words = (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
  if (words < 400 && PARKED_TEXT.test(text + ' ' + html.slice(0, 4000))) return forSale;
  if (words < 300 && PLACEHOLDER_TEXT.test(text)) {
    return { code: 'placeholder', error: `${shown} only shows a placeholder page ("${(text.match(PLACEHOLDER_TEXT) || [''])[0].trim()}"), not a finished brand website. Come back when the site is live, or book a free call for a hand audit.` };
  }
  const bodyMarkup = html.replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, ' ');
  if (words < 25 && !/<(img|svg|h1|h2|picture|video|canvas)\b/i.test(bodyMarkup)) {
    const jsBuilt = (html.match(/<script\b/gi) || []).length >= 3 || /id=["'](root|app|__next|__nuxt|svelte)["']|ng-version|data-reactroot/i.test(html);
    if (jsBuilt) return { code: 'jsonly', error: `${shown} builds its page with JavaScript after it loads, so there is no content for our quick scan to read. Book a free call and we'll audit it by hand.` };
    return { code: 'empty', error: `${shown} is almost empty: there are only ${words} words on the page, which isn't enough to audit a brand. Check the address, or enter the website the brand actually uses.` };
  }
  return null;
}

/* ------------------------------------------------------------- /finish */
async function finish(request, env, cors, ctx) {
  const q = await body(request);
  const lead = q.lead || {}, rep = q.report || {}, facts = q.facts || {};
  const name = clip(lead.name, 80), email = clip(lead.email, 120), goal = clip(lead.goal, 60);
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ ok: false, error: 'Missing contact details.' }, 422, cors);

  let ai = null;
  // the AI review costs money, so it gets the same per-visitor hourly limit as the scan itself
  const overLimit = env.ANTHROPIC_API_KEY ? await limited(request, env, 'f') : 0;
  if (env.ANTHROPIC_API_KEY && !overLimit && facts && typeof facts === 'object') {
    try { ai = await aiReview(env, facts, String(q.bodyText || '').slice(0, 3000), Array.isArray(q.posts) ? q.posts.slice(0, 6) : [], String(facts.share_image || '')); }
    catch (e) { ai = null; }
  }
  const record = { date: new Date().toISOString().slice(0, 16).replace('T', ' '), name, email, website: clip(rep.url, 300), goal, score: Number(rep.overall) || 0, status: clip(rep.status, 20), weakest: clip(rep.weakest, 40), posts: Number(rep.posts) || 0, ai: ai ? 'yes' : 'no' };
  const jobs = [];
  if (env.LEADS) jobs.push(env.LEADS.put('lead:' + Date.now() + ':' + (await sha(email)).slice(0, 8), JSON.stringify(record)));
  if (env.RESEND_API_KEY && env.NOTIFY_EMAIL) jobs.push(notify(env, record, rep, ai));
  if (jobs.length) ctx && ctx.waitUntil ? ctx.waitUntil(Promise.allSettled(jobs)) : await Promise.allSettled(jobs);
  return json({ ok: true, ai }, 200, cors);
}
function clip(v, n) { return String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, n); }

async function notify(env, r, rep, ai) {
  const lines = ['New brand audit on struqstudio.com', '', 'Name: ' + r.name, 'Email: ' + r.email, 'Website: ' + r.website, 'Goal: ' + (r.goal || '-'), `Score: ${r.score}/100 (${r.status})`, 'Weakest level: ' + (r.weakest || '-'), '', 'Levels:'];
  for (const l of (Array.isArray(rep.levels) ? rep.levels : []).slice(0, 5)) lines.push('  ' + clip(l.name, 40) + ': ' + (l.score == null ? 'not scored' : l.score + '/10'));
  const fixes = (ai && ai.fix_first) || rep.fix_first || [];
  if (fixes.length) { lines.push('', 'Fix first:'); fixes.slice(0, 3).forEach((f, i) => lines.push('  ' + (i + 1) + '. ' + clip(f, 240))); }
  await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { 'Authorization': 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'Struq Brand Audit <' + (env.FROM_EMAIL || 'onboarding@resend.dev') + '>', to: [env.NOTIFY_EMAIL], reply_to: r.email, subject: `Brand audit: ${clip(rep.brand, 60)} (${r.score}/100)`, text: lines.join('\n') })
  });
}

async function aiReview(env, facts, bodyText, posts, shareImage) {
  const content = [];
  if (shareImage && publicUrl(shareImage)) {
    const img = await fetchPublic(shareImage, 4_000_000, 8000, 'image/*');
    const mt = img.bytes && (img.type.match(/image\/(jpe?g|png|webp|gif)/i) || [])[1];
    if (mt) { content.push({ type: 'text', text: 'The website\'s share image:' }); content.push({ type: 'image', source: { type: 'base64', media_type: 'image/' + mt.toLowerCase().replace('jpg', 'jpeg'), data: b64(img.bytes) } }); }
  }
  posts.forEach((p, i) => {
    if (typeof p !== 'string' || p.length > 1_400_000 || !/^[A-Za-z0-9+/=]+$/.test(p)) return;
    content.push({ type: 'text', text: 'Uploaded post ' + (i + 1) + ':' });
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: p } });
  });
  const safeFacts = JSON.stringify(facts).slice(0, 24000);
  content.push({ type: 'text', text: 'Facts measured from the live website (JSON):\n' + safeFacts + '\n\nVisible text from the homepage:\n' + bodyText });
  const system = 'You are a senior brand auditor at Struq, a brand strategy and governance studio. Struq audits whether a brand holds together as a system or is "drifting". '
    + 'Judge the brand on five levels: L1 Visual Foundation (logo, colour, type, imagery, graphic language), L2 Visual System (layout, composition, templates, iconography, motion), '
    + 'L3 Brand Application (website, social, marketing, digital and physical touchpoints match), L4 Brand Control (guidelines, asset management, templates, team consistency, ownership; rely on the questionnaire), '
    + 'L5 Brand Effect (recognition, distinctiveness, clarity, perceived quality, intended impression). '
    + 'Be specific to this brand, cite what you can see, and write plainly for a busy founder: short sentences, no jargon, no flattery, no em dashes. '
    + 'Only judge what the evidence supports; if a level has little evidence, say what is missing. Reply with JSON only.';
  const schema = '{"headline":"one sentence, max 22 words, naming the brand\'s main strength and its main problem","summary":"two short sentences",'
    + '"levels":{"L1":{"score":0-10,"verdict":"one sentence"},"L2":{...},"L3":{...},"L4":{...},"L5":{...}},'
    + '"findings":[{"title":"max 8 words","detail":"1-2 sentences","evidence":"what you saw or measured"}] (2 to 4 items, most important first),'
    + '"fix_first":["three actions, most valuable first, each one sentence starting with a verb"],'
    + '"effect":{"recognition":"High|Medium|Low","distinctiveness":"High|Medium|Low","clarity":"Clear|Mixed|Unclear","quality":"Premium|Solid|Basic","impression":"two or three words"}}';
  content.push({ type: 'text', text: 'Return exactly this JSON shape:\n' + schema });
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 50000);
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', signal: ctl.signal,
    headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 1600, system, messages: [{ role: 'user', content }] })
  });
  clearTimeout(timer);
  if (!r.ok) return null;
  const j = await r.json();
  const txt = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  const m = txt.match(/\{[\s\S]*\}/);
  if (!m) return null;
  const ai = JSON.parse(m[0]);
  return ai && ai.levels ? ai : null;
}
