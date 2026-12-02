/* =====================================================================
   Struq Brand Audit: browser engine
   ---------------------------------------------------------------------
   The same checks and scoring as brand-audit/engine.php, run in the
   visitor's browser. The Struq Worker (brand-audit/worker/worker.js)
   fetches the website; this file measures it, scores the five Struq Vault
   levels and builds the report. Uploaded posts never leave the browser
   except as small previews for the optional AI review.
   window.StruqAuditEngine.run(form, files, workerUrl) -> Promise<report>
   ===================================================================== */
(function () {
  'use strict';

  function clean(s, max) { s = String(s == null ? '' : s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); return s.slice(0, max || 300); }
  function hexRgb(h) {
    h = String(h).replace(/^#/, '');
    if (h.length === 3 || h.length === 4) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length === 8) h = h.slice(0, 6);
    if (h.length !== 6 || !/^[0-9a-f]{6}$/i.test(h)) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function rgbHex(c) { return '#' + c.map(function (v) { return ('0' + Math.max(0, Math.min(255, Math.round(v))).toString(16)).slice(-2); }).join('').toUpperCase(); }
  function sat(c) { var mx = Math.max.apply(null, c) / 255, mn = Math.min.apply(null, c) / 255, l = (mx + mn) / 2; if (mx === mn) return 0; return (mx - mn) / (1 - Math.abs(2 * l - 1)); }
  function dist(a, b) { var rm = (a[0] + b[0]) / 2, dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2]; return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db) / 3; }
  function hue(c) { var r = c[0], g = c[1], b = c[2], mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (d === 0) return 0; var h = mx === r ? ((g - b) / d) % 6 : (mx === g ? (b - r) / d + 2 : (r - g) / d + 4); return ((h * 60) % 360 + 360) % 360; }
  function sortedEntries(obj) { return Object.keys(obj).map(function (k) { return [k, obj[k]]; }).sort(function (a, b) { return b[1] - a[1]; }); }
  /** Group similar colours. Returns [[rgb, weight], ...] heaviest first. */
  function cluster(weighted, tol) {
    var groups = [];
    sortedEntries(weighted).forEach(function (e) {
      var c = hexRgb(e[0]); if (!c) return;
      for (var i = 0; i < groups.length; i++) if (dist(groups[i][0], c) < tol) { groups[i][1] += e[1]; return; }
      groups.push([c, e[1]]);
    });
    return groups.sort(function (a, b) { return b[1] - a[1]; });
  }
  function absUrl(href, base) { try { return new URL(String(href || '').trim(), base).toString(); } catch (e) { return base; } }
  function words(s) { return (String(s).match(/[A-Za-z'’-]+/g) || []).length; }


  /* ------------------------------------------- render the page like a visitor
     The fetched page is drawn in a hidden, script-free frame at desktop width, then measured:
     colours by how much of the screen they actually cover (buttons count extra), typefaces by
     how much visible text uses them, and the logo by where it sits. Nothing from the brand's
     page can run: the frame has no permission to execute scripts. */
  function parseCss(c) {
    var m = String(c).match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?/i);
    if (!m) return null;
    var a = m[4] == null ? 1 : (m[4].indexOf('%') > -1 ? parseFloat(m[4]) / 100 : parseFloat(m[4]));
    return { hex: rgbHex([+m[1], +m[2], +m[3]]), a: a };
  }
  function renderPage(html, finalUrl, timeoutMs, hostBase) {
    return new Promise(function (resolve) {
      var done = false, f = document.createElement('iframe');
      var src = String(html)
        .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '').replace(/<script\b[^>]*>/gi, '')
        .replace(/<meta[^>]+http-equiv\s*=\s*["']?refresh[^>]*>/gi, '')
        .replace(/<(iframe|object|embed)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<base\b[^>]*>/gi, '');
      var head = '<base href="' + String(finalUrl).replace(/["<>]/g, '') + '"><meta name="referrer" content="no-referrer">';
      src = /<head\b[^>]*>/i.test(src) ? src.replace(/<head\b[^>]*>/i, function (m) { return m + head; }) : head + src;
      function finish() {
        if (done) return; done = true;
        var out = null;
        try { out = measure(f.contentDocument, f.contentWindow, finalUrl, hostBase); } catch (e) { out = null; }
        f.remove(); resolve(out);
      }
      f.setAttribute('sandbox', 'allow-same-origin');   // no allow-scripts: the brand's code never runs
      f.setAttribute('aria-hidden', 'true'); f.setAttribute('tabindex', '-1'); f.setAttribute('title', 'Brand audit preview');
      f.style.cssText = 'position:fixed;left:-20000px;top:0;width:1440px;height:2400px;border:0;opacity:0;pointer-events:none;';
      f.srcdoc = src;                                     // set before it joins the page, so the first load is the brand's page
      f.addEventListener('load', function () { if (f.contentDocument && f.contentDocument.body && f.contentDocument.body.childNodes.length) setTimeout(finish, 400); });
      setTimeout(finish, timeoutMs || 8000);
      document.body.appendChild(f);
    });
  }
  function measure(d, w, finalUrl, hostBase) {
    if (!d || !d.body) return null;
    var W = 1440, H = Math.min(4000, Math.max(900, d.documentElement.scrollHeight || 0));
    // Brand colours are read only from the places a brand deliberately colours: buttons, links, headings and the
    // header bar. Photos, decorative graphics and section backgrounds never count as brand colours.
    var sig = { cta: {}, link: {}, head: {}, header: {} }, neu = {}, fonts = {}, fT = 0, seen = 0;
    var add = function (o, k, v) { o[k] = (o[k] || 0) + v; };
    var els = d.body.getElementsByTagName('*'), cands = [];
    var home = (function () { try { var u = new URL(finalUrl); return u.origin + '/'; } catch (e) { return ''; } })();
    for (var i = 0; i < els.length && seen < 8000; i++) {
      var e = els[i], tag = e.tagName.toLowerCase();
      if (/^(script|style|noscript|template|head|meta|link|br|option)$/.test(tag)) continue;
      var r = e.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.top > H || r.bottom < 0 || r.right < 0 || r.left > W) continue;
      var cs = w.getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) continue;
      seen++;
      var area = (Math.min(r.right, W) - Math.max(r.left, 0)) * (Math.min(r.bottom, H) - Math.max(r.top, 0));
      var isCta = tag === 'button' || (tag === 'input' && /submit|button/i.test(e.type)) || (tag === 'a' && r.width < 420 && r.height < 120 && r.height >= 24);
      var b = parseCss(cs.backgroundColor);
      if (isCta) {                                                    // buttons: their fill, gradient or outline
        if (b && b.a > 0.35) add(sig.cta, b.hex, area);
        (/gradient/i.test(cs.backgroundImage) ? cs.backgroundImage.match(/rgba?\([^)]*\)/gi) || [] : []).forEach(function (g, gi, all) { var gc = parseCss(g); if (gc && gc.a > 0.35) add(sig.cta, gc.hex, area / all.length); });
        if ((!b || b.a <= 0.35) && parseFloat(cs.borderTopWidth) >= 1) { var bc = parseCss(cs.borderTopColor); if (bc && bc.a > 0.35) add(sig.cta, bc.hex, (r.width + r.height) * 2 * 6); }
      }
      if ((tag === 'header' || tag === 'nav' || e.getAttribute('role') === 'banner') && r.top < 200 && b && b.a > 0.35) add(sig.header, b.hex, area);
      if (b && b.a > 0.35 && area > W * 300 && !isCta) add(neu, b.hex, area / 1000);   // big surfaces: neutrals only
      var own = '';
      for (var c = e.firstChild; c; c = c.nextSibling) if (c.nodeType === 3) own += c.nodeValue;
      own = own.replace(/\s+/g, ' ').trim();
      if (own.length > 1) {
        var size = parseFloat(cs.fontSize) || 16, tw = own.length * size;
        var t = parseCss(cs.color);
        if (t && t.a > 0.35) {
          add(neu, t.hex, tw / 50);
          if (e.closest('a')) add(sig.link, t.hex, tw);
          if (e.closest('h1, h2, h3')) add(sig.head, t.hex, tw);
        }
        var fam = String(cs.fontFamily || '').trim();             // the whole stack: the brand face is its first non-system entry
        if (fam) { add(fonts, fam, tw); fT += tw; }
      }
      // logo candidates: near the top, a sensible size
      if ((tag === 'img' || tag === 'svg' || /logo/i.test((e.getAttribute('class') || '') + ' ' + (e.id || ''))) && r.top < 240 && r.width >= 10 && r.width <= 520 && r.height >= 10 && r.height <= 240 && r.width * r.height >= 160) cands.push([e, r]);
    }
    // score logo candidates
    var best = null, bestS = 0;
    cands.forEach(function (p) {
      var e = p[0], r = p[1], s = 0, hay = '';
      for (var a = e, k = 0; a && k < 4; a = a.parentElement, k++) hay += ' ' + (a.getAttribute('class') || '') + ' ' + (a.id || '') + ' ' + (a.getAttribute('aria-label') || '') + ' ' + (a.getAttribute('alt') || '') + ' ' + (a.getAttribute('title') || '');
      hay += ' ' + (e.getAttribute('src') || '');
      if (/logo|brand/i.test(hay)) s += 3;
      if (hostBase && hostBase.length > 2 && hay.toLowerCase().replace(/[^a-z0-9]/g, '').indexOf(hostBase) > -1) s += 2;   // labelled with the brand's own name
      if (e.closest('header, nav, [role=banner]')) s += 3;
      var link = e.closest('a[href]');
      if (link) { var h = link.href.split('#')[0].split('?')[0]; if (h === home || h + '/' === home || h === home.replace(/\/$/, '')) s += 3; }
      if (r.left < 480) s += 1;
      if (e.closest('[class*=slide], [class*=carousel], [class*=swiper], [class*=hero], main, article, footer')) s -= 3;
      if (s > bestS) { bestS = s; best = e; }
    });
    var logo = null;
    if (best && bestS >= 4) {
      var behind = '#FFFFFF';
      for (var up = best; up && up.nodeType === 1; up = up.parentElement) { var ub = parseCss(w.getComputedStyle(up).backgroundColor); if (ub && ub.a > 0.5) { behind = ub.hex; break; } }
      var tg = best.tagName.toLowerCase(), im = tg === 'img' ? best : best.querySelector('img'), sv = tg === 'svg' ? best : best.querySelector('svg');
      var alt = clean((im && im.getAttribute('alt')) || (best.closest('a[href]') || best).getAttribute('aria-label') || (sv && sv.getAttribute('aria-label')) || '', 80);
      if (im && (im.currentSrc || im.src)) logo = { type: 'image', src: im.currentSrc || im.src, alt: alt, bg: behind };
      else if (sv) {
        var svgSrc = '';
        try {                                                        // keep the drawn mark itself, with its on-screen colours
          var copy = sv.cloneNode(true), col = w.getComputedStyle(sv).color, box = sv.getBoundingClientRect();
          copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
          if (!copy.getAttribute('viewBox')) copy.setAttribute('viewBox', '0 0 ' + Math.round(box.width) + ' ' + Math.round(box.height));
          copy.setAttribute('width', Math.round(box.width)); copy.setAttribute('height', Math.round(box.height));
          var srcEls = [sv].concat([].slice.call(sv.querySelectorAll('*'))), cpEls = [copy].concat([].slice.call(copy.querySelectorAll('*')));
          srcEls.forEach(function (n, j) { var c2 = w.getComputedStyle(n), t2 = cpEls[j]; if (!t2) return; if (c2.fill && c2.fill !== 'none') t2.setAttribute('fill', c2.fill); if (c2.stroke && c2.stroke !== 'none') t2.setAttribute('stroke', c2.stroke); });
          var xml = new XMLSerializer().serializeToString(copy).replace(/currentColor/gi, col);
          if (xml.length < 60000 && !/<(script|foreignObject)\b|\son\w+=/i.test(xml)) svgSrc = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
        } catch (e) { svgSrc = ''; }
        logo = { type: 'svg', src: svgSrc, alt: alt || clean(sv.textContent, 80), bg: behind };
      }
    }
    // the logo's own colours, as shares of the drawn mark
    var logoCols = null;
    if (best && logo && logo.type === 'svg') {
      var lsv = best.tagName.toLowerCase() === 'svg' ? best : best.querySelector('svg'), lc = {}, lt = 0;
      if (lsv) [].slice.call(lsv.querySelectorAll('path,circle,rect,polygon,ellipse,text,use')).forEach(function (n) {
        var nc = w.getComputedStyle(n), nr = n.getBoundingClientRect(), na = Math.max(1, nr.width * nr.height);
        var fc = parseCss(nc.fill !== 'none' ? nc.fill : nc.stroke);
        if (fc && fc.a > 0.35) { lc[fc.hex] = (lc[fc.hex] || 0) + na; lt += na; }
      });
      if (lt) { logoCols = {}; Object.keys(lc).forEach(function (k) { logoCols[k] = lc[k] / lt; }); }
    }
    var logoUrl = logo && logo.type === 'image' ? logo.src : '';
    if (seen < 15) return null;   // nothing meaningful drew: fall back to reading the code
    var fontShare = {}; Object.keys(fonts).forEach(function (k) { fontShare[k] = fonts[k] / (fT || 1); });
    return { sig: sig, neu: neu, fonts: fontShare, logo: logo, logoCols: logoCols, logoUrl: logoUrl, elements: seen };
  }
  /** Colours of a logo image file, as shares of its visible pixels (small accents such as a dot still count). */
  function logoImageColours(f) {
    return new Promise(function (res) {
      if (!f) return res(null);
      var im = new Image();
      im.onload = function () {
        try {
          var c = document.createElement('canvas'); c.width = 60; c.height = 60;
          var x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, 60, 60);
          var px = x.getImageData(0, 0, 60, 60).data, buckets = {}, n = 0;
          for (var i = 0; i < px.length; i += 4) {
            if (px[i + 3] < 140) continue;
            var k = rgbHex([px[i], px[i + 1], px[i + 2]].map(function (v) { return Math.min(255, Math.floor(v / 20) * 20 + 10); }));
            buckets[k] = (buckets[k] || 0) + 1; n++;
          }
          if (n < 12) return res(null);
          var keep = sortedEntries(buckets).slice(0, 8).filter(function (e2) { return e2[1] / n >= 0.01; }), roots = keep.reduce(function (a2, e2) { return a2 + Math.sqrt(e2[1]); }, 0) || 1, out = {};
          keep.forEach(function (e2) { out[e2[0]] = Math.sqrt(e2[1]) / roots; });
          res(out);
        } catch (e) { res(null); }
      };
      im.onerror = function () { res(null); };
      im.src = 'data:' + f.type + ';base64,' + f.data;
    });
  }
  function isAccent(hx) { var c = hexRgb(hx); return !!c && Math.max.apply(null, c) - Math.min.apply(null, c) >= 45; }
  /** Keep the accent colours of a weighted map and scale them to add up to 1. */
  function accentShares(map) {
    var o = {}, t = 0;
    Object.keys(map || {}).forEach(function (k) { if (isAccent(k) && map[k] > 0) { o[k] = map[k]; t += map[k]; } });
    Object.keys(o).forEach(function (k) { o[k] /= t; });
    return o;
  }

  /* ---------------------------------------------------------- posts */
  function loadImage(file) {
    return new Promise(function (res) {
      var url = URL.createObjectURL(file), im = new Image();
      im.onload = function () { res(im); };
      im.onerror = function () { URL.revokeObjectURL(url); res(null); };
      im.src = url;
    });
  }
  async function analysePost(file) {
    if (!/^image\/(jpe?g|png|webp)$/i.test(file.type) || file.size > 6 * 1024 * 1024) return null;
    var im = await loadImage(file); if (!im) return null;
    var w = im.naturalWidth, h = im.naturalHeight;
    var c = document.createElement('canvas'); c.width = 48; c.height = 48;
    var x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, 48, 48);
    var d = x.getImageData(0, 0, 48, 48).data, buckets = {}, lum = 0;
    for (var i = 0; i < d.length; i += 4) {
      var px = [d[i], d[i + 1], d[i + 2]];
      lum += 0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2];
      if (sat(px) > 0.28 && Math.max.apply(null, px) > 50 && Math.min.apply(null, px) < 230) {
        var k = rgbHex(px.map(function (v) { return Math.floor(v / 24) * 24 + 12; }));
        buckets[k] = (buckets[k] || 0) + 1;
      }
    }
    var accents = cluster(buckets, 30).filter(function (g) { return g[1] >= 70; }).map(function (g) { return g[0]; }).slice(0, 3);
    var s = Math.min(1, 1024 / Math.max(w, h)), m = document.createElement('canvas');
    m.width = Math.round(w * s); m.height = Math.round(h * s);
    m.getContext('2d').drawImage(im, 0, 0, m.width, m.height);
    var jpeg = m.toDataURL('image/jpeg', 0.78).split(',')[1] || '';
    URL.revokeObjectURL(im.src);
    return { accents: accents, lum: lum / 2304, jpeg: jpeg, ratio: w / Math.max(1, h) };
  }

  /* Talk to the engine. Failures carry a reason so the page can say exactly what went wrong:
     network = the engine couldn't be reached, http = it answered with an error page. */
  async function post(workerUrl, path, payload, timeoutMs) {
    var url = workerUrl.replace(/\/+$/, '') + path, last = null;
    for (var attempt = 0; attempt < 2; attempt++) {          // one automatic retry on a dropped connection
      var ctl = window.AbortController ? new AbortController() : null;
      var timer = ctl ? setTimeout(function () { ctl.abort(); }, timeoutMs || 45000) : null;
      var r = null;
      try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: ctl ? ctl.signal : undefined }); }
      catch (e) { last = e; }
      if (timer) clearTimeout(timer);
      if (!r) continue;
      var data = null; try { data = await r.json(); } catch (e) { data = null; }
      if (!data || typeof data.ok !== 'boolean') { var bad = new Error('engine'); bad.offline = true; bad.reason = 'http'; bad.status = r.status; throw bad; }
      return data;
    }
    var down = new Error('engine'); down.offline = true; down.reason = (last && last.name === 'AbortError') ? 'timeout' : 'network'; throw down;
  }

  /* ============================================================ run */
  async function run(fd, files, workerUrl) {
    var get = function (k) { return String(fd.get(k) || ''); };
    var name = clean(get('name'), 80), email = get('email').trim(), goal = clean(get('goal'), 60), rawUrl = get('url').trim();
    var Q = {};
    ['assets', 'team', 'guidelines', 'templates'].forEach(function (k) { var v = get('q_' + k); Q[k] = v === '' || isNaN(+v) ? null : Math.max(0, Math.min(100, parseInt(v, 10))); });

    // 1. the Worker fetches the site (and its stylesheets) safely
    var siteRes = await post(workerUrl, '/site', { url: rawUrl, company_site: get('company_site') }, 60000);
    if (!siteRes.ok) return siteRes;
    var finalUrl = siteRes.url, html = siteRes.html, host = new URL(finalUrl).hostname.replace(/^www\./, '');

    var rendered = null;
    try { rendered = await renderPage(html, finalUrl, 8000, host.split('.')[0].replace(/[^a-z0-9]/gi, '').toLowerCase()); } catch (e) { rendered = null; }
    // uploaded posts and flyers are read first: they are one of the three sources of brand colour
    var postData = [], postErr = '';
    for (var pi = 0; pi < files.length && postData.length < 8; pi++) {
      if (files[pi].size > 6 * 1024 * 1024) { postErr = 'Some posts were over 6MB and were skipped.'; continue; }
      try { var pd = await analysePost(files[pi]); if (pd) postData.push(pd); } catch (e) {}
    }
    var dom = new DOMParser().parseFromString(html, 'text/html');
    var X = function (xp) { var out = []; try { var r = dom.evaluate(xp, dom, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null); for (var i = 0; i < r.snapshotLength; i++) out.push(r.snapshotItem(i)); } catch (e) {} return out; };
    var attr = function (xp, a) { var n = X(xp)[0]; return n ? String(n.getAttribute(a) || '').trim() : ''; };
    var text = function (xp) { var n = X(xp)[0]; return n ? clean(n.textContent) : ''; };
    var lc = "translate(@%,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')";
    var meta = function (k) { return attr("//meta[" + lc.replace('%', 'property') + "='" + k + "' or " + lc.replace('%', 'name') + "='" + k + "']", 'content'); };

    var title = text('//title'), desc = meta('description');
    var og = { title: meta('og:title'), site: meta('og:site_name'), image: meta('og:image'), desc: meta('og:description') };
    var twCard = meta('twitter:card'), themeColor = meta('theme-color');
    var favicon = attr("//link[contains(translate(@rel,'ICON','icon'),'icon')]", 'href');
    var touchIcon = attr("//link[contains(@rel,'apple-touch-icon')]", 'href');
    var h1s = X('//h1').map(function (n) { return clean(n.textContent, 160); }).filter(Boolean);
    var h2n = X('//h2').length;

    // logo: things marked "logo" first, then the home link in the header, then the first header image
    var logo = null;
    var hb = host.split('.')[0].replace(/[^a-z0-9]/gi, '').toLowerCase();
    var LC = "contains(translate(@class,'LOGO','logo'),'logo') or contains(translate(@id,'LOGO','logo'),'logo') or contains(translate(@aria-label,'LOGO','logo'),'logo')";
    var fu = finalUrl.replace(/'/g, ''), fu2 = fu.replace(/\/$/, '');
    var queries = [
      "(//header | //nav)//*[" + LC + "][self::img or self::svg or self::a or .//img or .//svg]",
      "(//header | //nav)//a[@href='/' or @href='./' or @href='index.html' or @href='" + fu + "' or @href='" + fu2 + "'][.//img or .//svg]",
      "(//header | //nav)//img[contains(translate(@src,'LOGO','logo'),'logo') or contains(translate(@alt,'LOGO','logo'),'logo')]",
      "//img[contains(translate(@src,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'" + hb + "') or contains(translate(@alt,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'" + hb + "')][contains(translate(@src,'LOGO','logo'),'logo') or contains(translate(@alt,'LOGO','logo'),'logo') or contains(translate(@class,'LOGO','logo'),'logo')]",
      "//a[@href='/' or @href='./' or @href='index.html'][.//img or .//svg]",
      "(//header | //nav)//img[not(contains(translate(@src,'QR','qr'),'qr'))]"
    ];
    for (var qi = 0; qi < queries.length && !logo; qi++) {
      var n = X(queries[qi])[0]; if (!n) continue;
      var tag = n.nodeName.toLowerCase();
      var img = tag === 'img' ? n : n.querySelector && n.querySelector('img');
      var svg = tag === 'svg' ? n : n.querySelector && n.querySelector('svg');
      if (img && (img.getAttribute('src') || img.getAttribute('data-src'))) logo = { type: 'image', src: absUrl(img.getAttribute('src') || img.getAttribute('data-src'), finalUrl), alt: clean(img.getAttribute('alt') || (n.getAttribute && n.getAttribute('aria-label')) || '', 80) };
      else if (svg) logo = { type: 'svg', src: '', alt: clean((n.getAttribute && n.getAttribute('aria-label')) || svg.getAttribute('aria-label') || svg.textContent, 80) };
    }

    if (rendered && rendered.logo) logo = rendered.logo;            // where it actually sits on screen beats a guess from the code
    else if (rendered && logo && !X("(//header | //nav)//img | (//header | //nav)//svg | //*[" + LC + "]").length) logo = null;

    // social, calls to action, images
    var socialNets = { 'instagram.com': 'Instagram', 'facebook.com': 'Facebook', 'x.com': 'X', 'twitter.com': 'X', 'linkedin.com': 'LinkedIn', 'tiktok.com': 'TikTok', 'youtube.com': 'YouTube', 'behance.net': 'Behance', 'pinterest.': 'Pinterest', 'wa.me': 'WhatsApp', 'whatsapp.com': 'WhatsApp', 'threads.net': 'Threads' };
    var social = {}, ctas = {}, navLinks = {};
    var ctaRe = /\b(book|contact|get started|start|shop|order|buy|call|enquir|quote|hire|work with|talk|chat|whatsapp|sign up|subscribe|apply|donate|reserve)\b/i;
    X('//a[@href]').forEach(function (a) {
      var href = String(a.getAttribute('href')).toLowerCase();
      Object.keys(socialNets).forEach(function (d) { if (href.indexOf(d) > -1) social[socialNets[d]] = true; });
      var t = clean(a.textContent, 60); if (t && ctaRe.test(t)) ctas[t] = true;
    });
    X('//button').forEach(function (b) { var t = clean(b.textContent, 60); if (t && /\b(book|contact|get started|start|shop|order|buy|call|enquir|quote|sign up|subscribe|apply|donate|reserve)\b/i.test(t)) ctas[t] = true; });
    X('//nav//a').forEach(function (a) { var t = clean(a.textContent, 40); if (t) navLinks[t] = true; });
    var imgs = X('//img'), imgN = imgs.length, imgAlt = imgs.filter(function (im) { return String(im.getAttribute('alt') || '').trim() !== ''; }).length;
    var footer = text('//footer');

    // visible text sample for the AI
    var bodyClone = dom.body ? dom.body.cloneNode(true) : null;
    if (bodyClone) bodyClone.querySelectorAll('script,style,noscript,svg').forEach(function (n) { n.remove(); });
    var bodyText = clean(bodyClone ? bodyClone.textContent : html, 3000);

    /* -------------------------------------------------- colours & type */
    var css = (html.match(/<style[^>]*>([\s\S]*?)<\/style>/gi) || []).map(function (s) { return s.replace(/<\/?style[^>]*>/gi, ''); }).join('\n');
    css += '\n' + (html.match(/style\s*=\s*"([^"]*)"/gi) || []).map(function (s) { return s.replace(/^style\s*=\s*"|"$/gi, ''); }).join(';\n');
    css += '\n' + (siteRes.css || []).join('\n');
    var sheets = siteRes.sheets || [], googleFonts = [];
    sheets.forEach(function (s) {
      var g = s.match(/fonts\.googleapis\.com\/css2?\?(.*)$/i);
      if (g) (decodeURIComponent(g[1]).match(/family=([^&:]+)/g) || []).forEach(function (f) { googleFonts.push(f.replace('family=', '').replace(/\+/g, ' ').trim()); });
    });
    (css.match(/@import\s+url\(["']?(https?:\/\/fonts\.googleapis\.com\/[^"')]+)/gi) || []).forEach(function (u) {
      (decodeURIComponent(u).match(/family=([^&:]+)/g) || []).forEach(function (f) { googleFonts.push(f.replace('family=', '').replace(/\+/g, ' ').trim()); });
    });
    var cssNC = css.replace(/\/\*[\s\S]*?\*\//g, '');
    var counts = {}, add = function (k, n) { counts[k] = (counts[k] || 0) + n; };
    var declRe = /(?:^|[^\w-])(?:color|background(?:-color)?|border(?:-[a-z]+)?-color|border(?:-[a-z]+)?|fill|stroke|outline|box-shadow|--[\w-]+)\s*:\s*([^;}{]+)/gi, dm;
    while ((dm = declRe.exec(cssNC))) {
      var v = dm[1];
      (v.match(/#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b/gi) || []).forEach(function (hx) { var c = hexRgb(hx); if (c) add(rgbHex(c), 1); });
      var rgRe = /rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,\/]+([\d.]+%?))?\s*\)/gi, rm;
      while ((rm = rgRe.exec(v))) {
        if (rm[4] && parseFloat(rm[4]) < (rm[4].indexOf('%') > -1 ? 35 : 0.35)) continue;   // faint overlays aren't brand colours
        add(rgbHex([Math.min(255, +rm[1]), Math.min(255, +rm[2]), Math.min(255, +rm[3])]), 1);
      }
    }
    /* Brand colours come from three places only, in this order of trust:
       1. the logo   2. the posts and flyers the visitor uploaded   3. the website's buttons, links, headings and header.
       A colour is reported as a brand colour if it is in the logo, or if it appears in both the posts and the website. */
    var logoShares = rendered && rendered.logoCols ? rendered.logoCols : null;
    if (!logoShares && logo && logo.type === 'image' && logo.src && /^https?:/i.test(logo.src)) {
      try {
        var lr = await post(workerUrl, '/images', { urls: [logo.src] }, 15000);
        if (lr && lr.ok && lr.images && lr.images[0]) logoShares = await logoImageColours(lr.images[0]);
      } catch (e) { logoShares = null; }
    }
    var srcLogo = accentShares(logoShares);
    var postTally = {};
    postData.forEach(function (p) { p.accents.forEach(function (a) { var k = rgbHex(a); postTally[k] = (postTally[k] || 0) + 1 / p.accents.length; }); });
    var srcPosts = accentShares(postTally);
    // Brandfetch's curated brand colours, when the engine has a Brandfetch key and knows the brand
    var bfColours = (siteRes.brandfetch && siteRes.brandfetch.colors) || [], bfTally = {};
    bfColours.forEach(function (c) { if (/accent|brand/i.test(c.type) || isAccent(c.hex)) bfTally[c.hex] = (bfTally[c.hex] || 0) + 1; });
    var srcBrandfetch = accentShares(bfTally);
    var srcSite = {}, siteNote = 'buttons, links, headings and header';
    if (rendered) {
      var mix = { cta: 0.4, header: 0.2, head: 0.2, link: 0.2 };
      Object.keys(mix).forEach(function (k) { var sh = accentShares(rendered.sig[k]); Object.keys(sh).forEach(function (hx) { srcSite[hx] = (srcSite[hx] || 0) + sh[hx] * mix[k]; }); });
    } else {
      srcSite = counts; siteNote = 'style code';                         // the page could not be drawn: fall back to the colours its code declares
    }
    if (themeColor && hexRgb(themeColor)) { srcSite[rgbHex(hexRgb(themeColor))] = (srcSite[rgbHex(hexRgb(themeColor))] || 0) + 0.1; }
    srcSite = accentShares(srcSite);

    var fams = [], SRC = { logo: srcLogo, brandfetch: srcBrandfetch, posts: srcPosts, site: srcSite };
    Object.keys(SRC).forEach(function (src) {
      sortedEntries(SRC[src]).forEach(function (e) {
        var c = hexRgb(e[0]), h = hue(c), fam = null;
        for (var i = 0; i < fams.length; i++) { var dh = Math.abs(fams[i].h - h); if (Math.min(dh, 360 - dh) < 22) { fam = fams[i]; break; } }
        if (!fam) { fam = { h: h, w: { logo: 0, brandfetch: 0, posts: 0, site: 0 }, mem: { logo: {}, brandfetch: {}, posts: {}, site: {} } }; fams.push(fam); }
        fam.w[src] += e[1]; fam.mem[src][e[0]] = e[1];
      });
    });
    fams.forEach(function (f) {
      f.has = { logo: f.w.logo >= 0.06, brandfetch: f.w.brandfetch >= 0.06, posts: f.w.posts >= 0.06, site: f.w.site >= 0.06 };
      f.score = 3 * f.w.logo + 3 * f.w.brandfetch + 2 * f.w.posts + f.w.site;
      var from = f.has.logo ? 'logo' : (f.has.brandfetch ? 'brandfetch' : (f.has.posts ? 'posts' : 'site'));
      f.lead = sortedEntries(f.mem[from])[0] ? sortedEntries(f.mem[from])[0][0] : sortedEntries(f.mem.site)[0][0];
    });
    var hasLogo = Object.keys(srcLogo).length > 0, hasPosts = Object.keys(srcPosts).length > 0;
    var brandFamilies = fams.filter(function (f) { return f.has.logo || f.has.brandfetch || (f.has.posts && f.has.site); });
    if (!brandFamilies.length) {                                    // nothing confirmed: show each source's main colours, clearly labelled, so any mismatch is visible
      brandFamilies = fams.filter(function (f) { return f.w.site >= (hasLogo ? 0.25 : 0.15); }).sort(function (a, b) { return b.w.site - a.w.site; }).slice(0, 3)
        .concat(fams.filter(function (f) { return f.w.posts >= 0.2 && !f.has.site; }).sort(function (a, b) { return b.w.posts - a.w.posts; }).slice(0, 2));
    }
    brandFamilies.sort(function (a, b) { return b.score - a.score; });
    var palette = brandFamilies.slice(0, 6).map(function (f) { return f.lead; });
    var paletteSources = brandFamilies.slice(0, 6).map(function (f) { return ['logo', 'brandfetch', 'posts', 'site'].filter(function (k) { return f.has[k]; }); });

    // how disciplined the website is: how many colour families its brand elements use
    var siteFams = fams.filter(function (f) { return f.w.site >= 0.08; });
    var accentCount = siteFams.length, nearDup = 0, dupPairs = [];
    siteFams.forEach(function (f) {
      var m = Object.keys(f.mem.site).filter(function (hx) { var c = hexRgb(hx), l = (Math.max.apply(null, c) + Math.min.apply(null, c)) / 510; return f.mem.site[hx] >= 0.03 && l > 0.18 && l < 0.85; });
      for (var i = 0; i < m.length; i++) for (var j = i + 1; j < m.length; j++) { var dd = dist(hexRgb(m[i]), hexRgb(m[j])); if (dd > 0 && dd < 10) { nearDup++; if (dupPairs.length < 2) dupPairs.push(m[i] + ' / ' + m[j]); } }
    });
    var logoFams = fams.filter(function (f) { return f.has.logo; });
    var siteTop = siteFams.slice().sort(function (a, b) { return b.w.site - a.w.site; })[0] || null;

    // neutrals: the page's main surfaces and text, plus any black, white or grey in the logo
    var neutralW = {};
    Object.keys((rendered && rendered.neu) || counts).forEach(function (hx) { if (!isAccent(hx)) neutralW[hx] = ((rendered && rendered.neu) || counts)[hx]; });
    Object.keys(logoShares || {}).forEach(function (hx) { if (!isAccent(hx)) neutralW[hx] = (neutralW[hx] || 0) + logoShares[hx] * 2000; });
    bfColours.forEach(function (c) { if (!isAccent(c.hex)) neutralW[c.hex] = (neutralW[c.hex] || 0) + 1500; });
    var paletteNeutrals = cluster(neutralW, 18).slice(0, 3).map(function (g) { return rgbHex(g[0]); });

    // typefaces
    var generic = /^(inherit|initial|unset|revert|serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-sans-serif|ui-serif|ui-monospace|ui-rounded|-apple-system|blinkmacsystemfont|segoe ui|roboto|helvetica neue|helvetica|arial|noto sans|liberation sans|apple color emoji|segoe ui emoji|segoe ui symbol|noto color emoji|var\(.*|times new roman|times|courier new|courier|georgia|verdana|tahoma|consolas|menlo|monaco|sfmono-regular|sf mono|liberation mono|lucida console|dejavu sans mono)$/i;
    var iconRe = /(awesome|icomoon|icon|glyph|unicons|feather|dashicons|eicons|ionicons|material symbols|material icons|remixicon|boxicons|bootstrap-icons|swiper-icons|slick|themify|flaticon|linearicons|elegant)/i;
    var fontW = {};
    var addFont = function (f, w) {
      f = String(f).trim().replace(/^["'\s]+|["'\s]+$/g, '');
      if (/^[\d.]|\/|\d(px|rem|em|%)/.test(f)) f = f.replace(/^.*?\d(?:px|rem|em|%|)(?:\/[\d.]+\w*)?\s+/, '').replace(/^["'\s]+|["'\s]+$/g, '');
      if (/^-?[\d.]|\/|^(normal|bold|italic|\d{3})$/i.test(f)) return;
      if (!f || generic.test(f) || iconRe.test(f) || f.length > 40) return;
      var k = f.toLowerCase(); fontW[k] = { name: f, w: ((fontW[k] && fontW[k].w) || 0) + w };
    };
    var r1 = /font-family\s*:\s*([^;}{!]+)/gi, fm; while ((fm = r1.exec(cssNC))) addFont(fm[1].split(',')[0], 1);
    var r2 = /--[\w-]*font[\w-]*\s*:\s*([^;}{]+)/gi; while ((fm = r2.exec(cssNC))) addFont(fm[1].split(',')[0], 2);
    var r3 = /font\s*:\s*[^;{}]*?\d+(?:px|rem|em|%)?(?:\/[\d.]+\w*)?\s+([^;{}]+)/gi; while ((fm = r3.exec(cssNC))) { var first = fm[1].split(',')[0]; if (!/^var\(/.test(first.trim())) addFont(first, 1); }
    googleFonts.forEach(function (g) { addFont(g, 3); });
    var faceNames = (cssNC.match(/@font-face\s*{[^}]*font-family\s*:\s*([^;]+)/gi) || []).map(function (s) { return s.replace(/^[\s\S]*font-family\s*:\s*/i, '').replace(/["'\s]/g, '').toLowerCase(); });
    var fw = Object.keys(fontW).map(function (k) { return fontW[k]; }).sort(function (a, b) { return b.w - a.w; });
    var families = fw.filter(function (f) { return f.w >= 2; }).map(function (f) { return f.name; });
    if (!families.length) families = fw.map(function (f) { return f.name; });
    if (rendered) {                                                  // typefaces visible text is actually set in (3%+ of it)
      var faceShare = {};
      Object.keys(rendered.fonts).forEach(function (stack) {
        var face = stack.split(',').map(function (x) { return x.replace(/["']/g, '').trim(); }).filter(function (x) { return x && !generic.test(x) && !iconRe.test(x) && x.length <= 40; })[0];
        if (face) faceShare[face] = (faceShare[face] || 0) + rendered.fonts[stack];
      });
      families = Object.keys(faceShare).filter(function (k) { return faceShare[k] >= 0.03; }).sort(function (a, b) { return faceShare[b] - faceShare[a]; });
    }
    families = families.slice(0, 8);
    var familyCount = families.length, iconLibs = 0, iconHay = html + ' ' + sheets.join(' ') + ' ' + faceNames.join(' ');
    ['font-?awesome|fontawesome', 'bootstrap-icons', 'material-(?:icons|symbols)', 'ionicons', 'icomoon', 'unicons', 'feather', 'remixicon', 'boxicons', 'flaticon', 'themify', 'linearicons'].forEach(function (lib) { if (new RegExp(lib, 'i').test(iconHay)) iconLibs++; });

    /* ------------------------------------------------------ brand name */
    var hostBase = hb, norm = function (x) { return String(x).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); };
    var brandName = '', titleParts = title.split(/\s+[|\-–—:·•]\s+/);
    [og.site].concat(titleParts, [(logo && logo.alt) || '']).some(function (c) {
      c = String(c || '').replace(/\b(logo|home|homepage|official site|official website)\b/gi, '').trim();
      if (c && c.length <= 32 && hostBase && norm(c).indexOf(hostBase) > -1) { brandName = c; return true; }
      return false;
    });
    if (!brandName && og.site && og.site.length <= 32) brandName = og.site.trim();
    if (!brandName) brandName = (hostBase || host).charAt(0).toUpperCase() + (hostBase || host).slice(1);
    if (brandName.length > 20 && words(brandName) > 2) { var bm = brandName.match(new RegExp('\\b(' + hostBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')\\b', 'i')); if (bm) brandName = bm[1].charAt(0).toUpperCase() + bm[1].slice(1); }
    var nameKey = norm(brandName), nameIn = function (s) { return !!nameKey && norm(s).indexOf(nameKey) > -1; };
    var nameHits = [nameIn(title), nameIn(og.title + ' ' + og.site), nameIn(((logo && logo.alt) || '') + ' ' + ((logo && logo.src) || '')), nameIn(footer)].filter(Boolean).length;


    /* ======================================================== checks */
    var C = {}, chk = function (lvl, label, status, value, fix) { (C[lvl] = C[lvl] || []).push({ label: label, status: status, value: String(value), fix: fix || '' }); };
    var SCORE = { pass: 10, warn: 6, fail: 2 };
    var isSvg = logo && /\.svg(\?|$)/i.test(logo.src || '');
    chk('L1', 'Logo on the site', logo ? 'pass' : 'fail', logo ? (logo.type === 'svg' ? 'Found (vector)' : 'Found') : 'Not found', 'Put the logo in the header, linked to the homepage, so every page carries the mark.');
    if (logo && logo.type === 'image') { var ext = ((new URL(logo.src, finalUrl).pathname.split('.').pop() || '') + '').toUpperCase(); chk('L1', 'Logo file type', isSvg ? 'pass' : 'warn', isSvg ? 'SVG' : (ext && ext.length <= 5 ? ext : 'Image'), 'Use an SVG logo so it stays sharp on every screen.'); }
    chk('L1', 'Browser tab icon', favicon ? 'pass' : 'fail', favicon ? 'Set' : 'Missing', 'Add a favicon made from your mark so the brand shows in every browser tab and bookmark.');
    chk('L1', 'Phone home-screen icon', touchIcon ? 'pass' : 'warn', touchIcon ? 'Set' : 'Missing', 'Add an apple-touch-icon so the brand shows properly when someone saves the site to a phone.');
    if (logoFams.length && siteTop) {
      var usesLogo = siteTop.has.logo, someLogo = siteFams.some(function (f) { return f.has.logo; });
      chk('L1', 'Website uses the logo colours', usesLogo ? 'pass' : (someLogo ? 'warn' : 'fail'), usesLogo ? 'Main site colour is a logo colour' : (someLogo ? 'Logo colours are secondary' : 'None of the logo colours'), 'Lead the website\'s buttons, links and headings with the logo\'s colours, so the site and the mark read as one brand.');
    }
    if (accentCount === 0 && paletteNeutrals.length) chk('L1', 'Brand colours in use', 'pass', 'Monochrome (black, white, greys)', 'Keep the monochrome palette strict: the same black, white and greys everywhere.');
    else chk('L1', 'Brand colours in use', accentCount === 0 ? 'warn' : (accentCount <= 3 ? 'pass' : (accentCount <= 5 ? 'warn' : 'fail')), accentCount === 0 ? 'None detected' : accentCount + ' colour famil' + (accentCount === 1 ? 'y' : 'ies'), accentCount === 0 ? 'Choose 1–3 brand colours and use them on the site so it is recognisable at a glance.' : 'Lock the palette to 1–3 brand colours (tints of them are fine) and remove the rest from the site styles.');
    chk('L1', 'Near-duplicate colours', nearDup === 0 ? 'pass' : (nearDup <= 3 ? 'warn' : 'fail'), nearDup === 0 ? 'None' : nearDup + ' pair' + (nearDup === 1 ? '' : 's') + ' (' + dupPairs.join(', ') + ')', 'Merge colours that are almost the same (two slightly different blues, for example) into one exact value.');
    chk('L1', 'Typefaces in use', familyCount === 0 ? 'warn' : (familyCount <= 2 ? 'pass' : (familyCount === 3 ? 'warn' : 'fail')), familyCount === 0 ? 'System fonts only' : familyCount + ' famil' + (familyCount === 1 ? 'y' : 'ies'), 'Settle on one or two typefaces: one for headings, one for text.');
    chk('L1', 'Image descriptions', imgN === 0 ? 'warn' : (imgAlt / imgN >= 0.8 ? 'pass' : (imgAlt / imgN >= 0.5 ? 'warn' : 'fail')), imgAlt + '/' + imgN, 'Describe every image (alt text). It helps search, accessibility and how the brand is read.');

    chk('L2', 'One main headline', h1s.length === 1 ? 'pass' : (h1s.length === 0 ? 'fail' : 'warn'), h1s.length, 'Give each page exactly one main headline (H1) so the hierarchy is clear.');
    chk('L2', 'Section headings', h2n >= 3 ? 'pass' : (h2n >= 1 ? 'warn' : 'fail'), h2n, 'Break the page into clearly titled sections so the layout follows a system.');
    chk('L2', 'Icon libraries', iconLibs <= 1 ? 'pass' : (iconLibs === 2 ? 'warn' : 'fail'), iconLibs === 0 ? 'None / custom' : iconLibs, 'Use one icon set, in one style, across the site.');
    if (postData.length >= 2) {
      var lums = postData.map(function (p) { return p.lum; }), mean = lums.reduce(function (a, b) { return a + b; }, 0) / lums.length;
      var sd = Math.sqrt(lums.reduce(function (a, l) { return a + (l - mean) * (l - mean); }, 0) / lums.length);
      chk('L2', 'Post tone consistency', sd < 28 ? 'pass' : (sd < 45 ? 'warn' : 'fail'), sd < 28 ? 'Even' : (sd < 45 ? 'Mixed' : 'All over'), 'Keep posts to one lighting and background treatment so the feed reads as one brand.');
      var rc = {}; postData.forEach(function (p) { var k = (Math.round(p.ratio * 10) / 10).toFixed(1); rc[k] = (rc[k] || 0) + 1; });
      var dom2 = Math.max.apply(null, Object.keys(rc).map(function (k) { return rc[k]; }));
      chk('L2', 'Post formats', dom2 / postData.length >= 0.75 ? 'pass' : 'warn', dom2 + '/' + postData.length + ' same shape', 'Design posts on one or two fixed templates (for example 4:5 and 9:16).');
    }
    if (Q.templates !== null) chk('L2', 'Design templates', Q.templates >= 90 ? 'pass' : (Q.templates >= 50 ? 'warn' : 'fail'), Q.templates >= 90 ? 'Locked system' : (Q.templates >= 50 ? 'Some' : 'None'), 'Build a locked template set so every new piece starts from the system, not from scratch.');

    chk('L3', 'Name used consistently', nameHits >= 3 ? 'pass' : (nameHits === 2 ? 'warn' : 'fail'), nameHits + '/4 places', 'Use the same brand name, spelled the same way, in the page title, share title, logo and footer.');
    chk('L3', 'Share image', og.image ? 'pass' : 'fail', og.image ? 'Set' : 'Missing', 'Add a branded share image (og:image) so links posted on WhatsApp, LinkedIn and X carry the brand.');
    var shareTags = [og.title, og.desc, og.image, twCard].filter(Boolean).length;
    chk('L3', 'Link preview tags', shareTags >= 4 ? 'pass' : (shareTags >= 2 ? 'warn' : 'fail'), shareTags + '/4', 'Fill in the share title, description, image and card type so every shared link looks designed.');
    chk('L3', 'Search description', desc ? (desc.length >= 70 && desc.length <= 170 ? 'pass' : 'warn') : 'fail', desc ? desc.length + ' characters' : 'Missing', 'Write a 120–160 character description that says what the brand does, in its own voice.');
    var socialN = Object.keys(social).length;
    chk('L3', 'Social profiles linked', socialN >= 2 ? 'pass' : (socialN === 1 ? 'warn' : 'fail'), socialN ? Object.keys(social).join(', ') : 'None', 'Link the brand\'s active social profiles from the site so the touchpoints connect.');
    var ctaN = Object.keys(ctas).length;
    chk('L3', 'Clear next step', ctaN >= 2 ? 'pass' : (ctaN === 1 ? 'warn' : 'fail'), ctaN ? Object.keys(ctas).slice(0, 3).join(', ') : 'None found', 'Give visitors one obvious action (Book, Order, Contact) and repeat it through the page.');
    if (siteRes.redirected && siteRes.redirected.to) chk('L3', 'Address leads to the brand', 'warn', siteRes.redirected.from + ' → ' + siteRes.redirected.to, 'Make the address people type land on the brand\'s own site, or move the brand to the domain it actually uses.');
    var https = /^https:\/\//.test(finalUrl);
    chk('L3', 'Secure connection', https ? 'pass' : 'fail', https ? 'HTTPS' : 'Not secure', 'Turn on HTTPS. Browsers mark the site "Not secure" without it, which damages trust.');
    if (postData.length && palette.length) {
      var siteC = palette.map(hexRgb), match = 0;
      postData.forEach(function (p) { var hit = !p.accents.length; p.accents.forEach(function (a) { siteC.forEach(function (s) { if (dist(a, s) < 55) hit = true; }); }); if (hit) match++; });
      chk('L3', 'Posts match the brand colours', match / postData.length >= 0.75 ? 'pass' : (match / postData.length >= 0.4 ? 'warn' : 'fail'), match + '/' + postData.length + ' posts', 'Design posts from the same locked palette as the logo and website so social and site feel like one brand.');
    }

    var qLabels = { assets: ['Master logo files', 'Keep master logo files in one shared, named folder everyone can reach.'], team: ['People posting', 'When several people post, give them one template set and one approver.'], guidelines: ['Brand guidelines', 'Write down the rules: logo use, colours, type, voice. Even two pages beats none.'], templates: ['Template system', 'Build locked Canva or Figma templates so the team can\'t drift.'] };
    var qText = { assets: { 0: 'Scattered', 50: 'Shared folder', 100: 'Brand hub' }, team: { 100: 'One person', 50: '2–3 people', 20: '4+ people' }, guidelines: { 0: 'None', 40: 'Old / partial', 100: 'Up to date' }, templates: { 0: 'None', 50: 'Some', 100: 'Locked system' } };
    var answered = 0;
    Object.keys(Q).forEach(function (k) { var v = Q[k]; if (v === null) return; answered++; chk('L4', qLabels[k][0], v >= 90 ? 'pass' : (v >= 40 ? 'warn' : 'fail'), qText[k][v] || (v + '/100'), qLabels[k][1]); });

    var headline = h1s[0] || '', hWords = headline ? words(headline) : 0;
    chk('L5', 'Headline says what you do', !headline ? 'fail' : (hWords >= 3 && hWords <= 14 ? 'pass' : 'warn'), !headline ? 'No headline' : '“' + headline.slice(0, 70) + (headline.length > 70 ? '…' : '') + '”', 'Open with one plain sentence that says what the brand does and for whom.');
    chk('L5', 'Recognisable at a glance', (logo && favicon && nameHits >= 3) ? 'pass' : ((logo && (favicon || nameHits >= 2)) ? 'warn' : 'fail'), (logo ? 'Logo' : 'No logo') + ' · ' + (favicon ? 'icon' : 'no icon') + ' · name ' + nameHits + '/4', 'Make the mark, the icon and the name show up the same way everywhere.');

    /* ======================================================= scoring */
    var LEVELS = [
      ['L1', 'Visual Foundation', 25, 'Logo, colour, typography, imagery'],
      ['L2', 'Visual System', 20, 'Layout, hierarchy, icons, templates'],
      ['L3', 'Brand Application', 20, 'Website, social, sharing, touchpoints'],
      ['L4', 'Brand Control', 20, 'Guidelines, files, templates, ownership'],
      ['L5', 'Brand Effect', 15, 'Clarity, recognition, distinctiveness, quality']
    ];
    var lvlScore = {};
    LEVELS.forEach(function (L) { var cs = C[L[0]] || []; lvlScore[L[0]] = cs.length ? cs.reduce(function (s, c) { return s + SCORE[c.status]; }, 0) / cs.length : null; });

    /* ============================ AI review, lead email (via the Worker) */
    var facts = {
      brand_name: brandName, website: finalUrl, stated_goal: goal || 'not given', page_title: title, main_headline: headline, description: desc,
      navigation: Object.keys(navLinks), accent_colours: palette, neutrals: paletteNeutrals, typefaces: families, calls_to_action: Object.keys(ctas),
      social_profiles: Object.keys(social), questionnaire: Q, measured_checks: C, share_image: og.image ? absUrl(og.image, finalUrl) : ''
    };

    function build(ai) {
      var levelsOut = LEVELS.map(function (L) {
        var id = L[0], rule = lvlScore[id];
        var aiS = ai && ai.levels && ai.levels[id] && !isNaN(+ai.levels[id].score) ? Math.max(0, Math.min(10, +ai.levels[id].score)) : null;
        var s = rule === null ? aiS : (aiS === null ? rule : 0.55 * rule + 0.45 * aiS);
        if (id === 'L4' && answered === 0) s = null;
        var cs = C[id] || [], worst = null;
        cs.forEach(function (c) { if (c.status !== 'pass' && (!worst || SCORE[c.status] < SCORE[worst.status])) worst = c; });
        var verdict;
        if (ai && ai.levels && ai.levels[id] && ai.levels[id].verdict) verdict = clean(ai.levels[id].verdict, 220);
        else if (s === null) verdict = id === 'L4' ? 'Answer the four quick questions to score how the brand is controlled.' : 'Not enough to measure on this page.';
        else if (!worst) verdict = 'Everything we measured here holds together.';
        else verdict = worst.label + ': ' + worst.value.charAt(0).toLowerCase() + worst.value.slice(1) + '. ' + worst.fix;
        return { id: id, name: L[1], about: L[3], weight: L[2], score: s === null ? null : Math.round(s), verdict: verdict, checks: cs };
      });
      var wSum = 0, tot = 0;
      levelsOut.forEach(function (l) { if (l.score !== null) { tot += l.score * l.weight; wSum += l.weight; } });
      var overall = wSum ? Math.round(tot / wSum * 10) : 0;
      var status = overall >= 85 ? 'Locked' : (overall >= 60 ? 'Drifting' : 'Broken');
      var scored = levelsOut.filter(function (l) { return l.score !== null; }).sort(function (a, b) { return a.score - b.score; });
      var weakest = scored[0] || null, all = [];
      Object.keys(C).forEach(function (k) { all = all.concat(C[k]); });
      var passed = all.filter(function (c) { return c.status === 'pass'; }).length, ranked = [];
      levelsOut.forEach(function (l) { l.checks.forEach(function (c) { if (c.status !== 'pass') ranked.push({ c: c, w: (c.status === 'fail' ? 2 : 1) * l.weight, level: l.name }); }); });
      ranked.sort(function (a, b) { return b.w - a.w; });
      var findings = (ai && ai.findings) || ranked.slice(0, 3).map(function (r) { return { title: r.c.label + (r.c.status === 'fail' ? ': failing' : ': needs work'), detail: r.c.fix, evidence: r.level + ': ' + r.c.value }; });
      var fix = (ai && ai.fix_first) || ranked.slice(0, 3).map(function (r) { return r.c.fix; });
      var strong = levelsOut.filter(function (l) { return l.score !== null && l.score >= 8; });
      var headlineOut = (ai && ai.headline) || (weakest
        ? brandName + (strong.length ? ' has a solid ' + strong[0].name.toLowerCase() : ' has the basics in place') + ', but its ' + weakest.name.toLowerCase() + ' is where it drifts.'
        : brandName + ' holds together across everything we could measure.');
      var summary = (ai && ai.summary) || ('We checked ' + all.length + ' things on ' + host + (postData.length ? ' and ' + postData.length + ' uploaded post' + (postData.length === 1 ? '' : 's') : '') + '. ' + (ranked.length ? 'Start with the fixes below; they move the score the most.' : 'Keep the system locked as the brand grows.'));
      var d = new Date(), months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      return {
        ok: true,
        brand: { name: brandName, host: host, url: finalUrl, checked: d.getUTCDate() + ' ' + months[d.getUTCMonth()] + ' ' + d.getUTCFullYear(), logo: (logo && logo.src) || '', logoBg: (logo && logo.bg) || '', goal: goal },
        overall: overall, status: status, weakest: weakest ? { name: weakest.name, score: weakest.score } : null,
        checks: { passed: passed, total: all.length },
        headline: clean(headlineOut, 240), summary: clean(summary, 400),
        palette: palette, paletteSources: paletteSources, neutrals: paletteNeutrals, fonts: families, levels: levelsOut,
        findings: (Array.isArray(findings) ? findings : []).slice(0, 4).map(function (f) { return { title: clean(f.title, 90), detail: clean(f.detail, 300), evidence: clean(f.evidence, 200) }; }),
        fix_first: (Array.isArray(fix) ? fix : []).slice(0, 3).map(function (f) { return clean(f, 240); }),
        effect: (ai && ai.effect) || null, posts: postData.length, note: postErr, ai: !!ai,
        source: { host: host, styleFiles: (siteRes.css || []).length, redirected: siteRes.redirected || null, rendered: !!rendered, colourFrom: { logo: hasLogo ? 'colour' : (logoShares && Object.keys(logoShares).length ? 'mono' : 'none'), brandfetch: siteRes.brandfetch ? (bfColours.length ? 'yes' : 'unknown') : 'off', posts: postData.length, site: siteNote } }
      };
    }

    var draft = build(null), ai = null;
    try {
      var fin = await post(workerUrl, '/finish', {
        lead: { name: name, email: email, goal: goal }, facts: facts, bodyText: bodyText,
        posts: postData.slice(0, 6).map(function (p) { return p.jpeg; }),
        report: { url: finalUrl, brand: brandName, overall: draft.overall, status: draft.status, weakest: draft.weakest && draft.weakest.name, posts: postData.length, levels: draft.levels.map(function (l) { return { name: l.name, score: l.score }; }), fix_first: draft.fix_first }
      });
      if (fin.ok && fin.ai && fin.ai.levels) ai = fin.ai;
    } catch (e) { ai = null; }   // the report still stands on the measured checks
    return ai ? build(ai) : draft;
  }

  window.StruqAuditEngine = { run: run };
})();
