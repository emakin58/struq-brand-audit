/* =====================================================================
   Struq Brand Audit: form + report
   ---------------------------------------------------------------------
   Put this where the audit should appear (see brand-audit.html):
     <div class="sa" data-sa data-call="index.html#contact"></div>
       data-call : where "Book a free call" goes
   brand-audit.html?url=yourbrand.com pre-fills the website field;
   brand-audit.html#example opens the example report.
   The scan runs on the Struq Worker (see struq-audit-config.js) or, as a backup, on
   brand-audit/engine.php. Nothing secret lives here.
   ===================================================================== */
(function () {
  var ENGINE = 'brand-audit/engine.php';
  var DM_LINK = 'https://instagram.com/struq.studio';

  var GOALS = ['Launching a new brand', 'Rebranding', 'Growing an existing brand', 'Fixing inconsistency', 'Other'];
  var QUESTIONS = [
    { id: 'assets', label: 'Where is the master logo kept?', opts: [['0', 'In DMs / scattered'], ['50', 'A shared folder'], ['100', 'A proper brand hub']] },
    { id: 'team', label: 'How many people post for the brand?', opts: [['100', 'Just one person'], ['50', '2–3 people'], ['20', '4 or more']] },
    { id: 'guidelines', label: 'Do you have brand guidelines?', opts: [['0', 'No'], ['40', 'Old or partial'], ['100', 'Yes, up to date']] },
    { id: 'templates', label: 'Do you design from templates?', opts: [['0', 'No, from scratch'], ['50', 'Some'], ['100', 'A locked template system']] }
  ];
  var STEPS = ['Opening the website', 'Finding the logo and name', 'Measuring colours and typefaces', 'Checking how the brand travels', 'Reviewing your posts', 'Scoring the five levels'];

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'html') n.innerHTML = attrs[k];
      else if (k === 'class') n.className = attrs[k];
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) n.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }
  var ARROWS = new Array(7).join('<span><img src="assets/images/icon/button-arrow.svg" alt=""></span>');
  /** The site's blue button with the lime arrow box (same markup as "See the System"). */
  function iconBtn(tag, label, attrs) {
    var b = el(tag, attrs);
    b.className = 'wpr-btn with-icon' + (attrs && attrs['class'] ? ' ' + attrs['class'] : '');
    b.innerHTML = '<div class="inner"><div class="icon">' + ARROWS + '</div></div><span class="sa-label-text"></span>';
    b.querySelector('.sa-label-text').textContent = label;
    return b;
  }
  var tone = function (s) { return s === 'pass' ? 'sa-s-pass' : s === 'warn' ? 'sa-s-warn' : 'sa-s-fail'; };
  var word = function (s) { return s === 'pass' ? 'Pass' : s === 'warn' ? 'Warning' : 'Fail'; };
  var scoreTone = function (v) { return v >= 8 ? 'pass' : v >= 6 ? 'warn' : 'fail'; };

  function mount(root, n) {
    var dark = root.getAttribute('data-variant') === 'dark';
    var callHref = root.getAttribute('data-call') || '#contact';
    var id = function (s) { return 'sa' + n + '-' + s; };
    var files = [];

    /* ---------------- heading ---------------- */
    var wrap = el('div', { class: 'sa-wrap' });
    if (root.getAttribute('data-head') === 'on') {
      wrap.appendChild(el('div', { class: 'sa-head' }, [
        el('span', { class: 'sa-tag', text: 'Free brand audit' }),
        el('h2', { class: 'sa-title', html: 'Is your brand<br><span>drifting?</span>' }),
        el('p', { class: 'sa-lede', text: 'We scan your website across Struq\'s five brand levels, measure what holds together and what leaks, and tell you what to fix first. Free.' })
      ]));
    }

    /* ---------------- form ---------------- */
    var err = el('p', { class: 'sa-err', role: 'alert' });
    var url = el('input', { type: 'text', id: id('url'), name: 'url', placeholder: 'yourbrand.com', autocomplete: 'url', inputmode: 'url', required: '' });
    var name = el('input', { type: 'text', id: id('name'), name: 'name', placeholder: 'Ada Okafor', autocomplete: 'name', required: '' });
    var email = el('input', { type: 'email', id: id('email'), name: 'email', placeholder: 'ada@yourbrand.com', autocomplete: 'email', required: '' });
    var goal = el('select', { id: id('goal'), name: 'goal' }, [el('option', { value: '', text: 'Select a stage' })].concat(GOALS.map(function (g) { return el('option', { value: g, text: g }); })));
    var fileIn = el('input', { type: 'file', id: id('files'), accept: 'image/jpeg,image/png,image/webp', multiple: '', hidden: '' });
    var thumbs = el('div', { class: 'sa-thumbs' });
    var dropText = el('span', { html: '<b>Add 3–8 recent Instagram posts or flyers</b><br>Screenshots are fine. Their colours are compared with the logo and website. JPG, PNG or WebP.' });
    var drop = el('div', { class: 'sa-drop', role: 'button', tabindex: '0', 'aria-label': 'Add posts or flyers' }, [dropText]);
    function addFiles(list) {
      Array.prototype.forEach.call(list, function (f) { if (/^image\/(jpeg|png|webp)$/.test(f.type) && files.length < 8) files.push(f); });
      drawThumbs();
    }
    function drawThumbs() {
      thumbs.innerHTML = '';
      files.forEach(function (f, i) {
        var u = URL.createObjectURL(f);
        thumbs.appendChild(el('span', null, [el('img', { src: u, alt: '' }), el('button', { type: 'button', 'aria-label': 'Remove ' + f.name, text: '×', onclick: function () { files.splice(i, 1); drawThumbs(); } })]));
      });
      dropText.innerHTML = files.length ? '<b>' + files.length + ' post' + (files.length === 1 ? '' : 's') + ' added</b><br>Click to add more (up to 8).' : '<b>Add 3–8 recent Instagram posts or flyers</b><br>Screenshots are fine. Their colours are compared with the logo and website. JPG, PNG or WebP.';
    }
    drop.addEventListener('click', function () { fileIn.click(); });
    drop.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileIn.click(); } });
    drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('sa-over'); });
    drop.addEventListener('dragleave', function () { drop.classList.remove('sa-over'); });
    drop.addEventListener('drop', function (e) { e.preventDefault(); drop.classList.remove('sa-over'); addFiles(e.dataTransfer.files); });
    fileIn.addEventListener('change', function () { addFiles(fileIn.files); fileIn.value = ''; });

    var qs = el('div', { class: 'sa-qs' }, QUESTIONS.map(function (q) {
      return el('div', null, [
        el('label', { for: id('q-' + q.id), text: q.label }),
        el('select', { id: id('q-' + q.id), name: 'q_' + q.id }, [el('option', { value: '', text: 'Choose one' })].concat(q.opts.map(function (o) { return el('option', { value: o[0], text: o[1] }); })))
      ]);
    }));
    var more = el('details', { class: 'sa-more' }, [
      el('summary', null, [el('span', null, ['Sharpen your score', el('small', { text: 'Optional: add your posts and answer 4 quick questions' })]), el('span', { class: 'sa-plus', 'aria-hidden': 'true' })]),
      el('div', { class: 'sa-more-body' }, [drop, fileIn, thumbs, qs])
    ]);
    var run = iconBtn('button', 'Audit My Brand', { type: 'submit' });
    var setRun = function (t) { run.querySelector('.sa-label-text').textContent = t; };
    var form = el('form', { class: 'sa-form', novalidate: '' }, [
      el('div', { class: 'sa-grid' }, [
        el('div', { class: 'sa-field' }, [el('label', { for: id('url'), text: 'Brand website' }), url]),
        el('div', { class: 'sa-field' }, [el('label', { for: id('name'), text: 'Full name' }), name]),
        el('div', { class: 'sa-field' }, [el('label', { for: id('email'), text: 'Email address' }), email]),
        el('div', { class: 'sa-field' }, [el('label', { for: id('goal'), text: 'Where is the brand right now?' }), goal])
      ]),
      el('input', { type: 'text', name: 'company_site', class: 'sa-hp', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' }),
      more, err,
      el('div', { class: 'sa-foot' }, [el('span', { text: 'Free to use · about 20 seconds' }), run])
    ]);
    var exampleBtn = el('button', { type: 'button', class: 'sa-link', text: 'See an example audit' });
    var fair = el('div', { class: 'sa-fair' }, [
      el('span', { text: 'Fair use: 20 audits an hour (only finished reports count). We scan the page you submit, not the whole site. Results are automated; a Struq strategist reviews every audit.' }),
      exampleBtn
    ]);
    var stage = el('div');
    wrap.append(form, fair, stage);
    root.innerHTML = '';
    root.appendChild(wrap);

    /* ---------------- progress ---------------- */
    var timer = null;
    function showProgress(hasPosts) {
      var stepLabels = STEPS.filter(function (s) { return hasPosts || s !== 'Reviewing your posts'; });
      var items = stepLabels.map(function (s) { return el('li', null, [el('i', { 'aria-hidden': 'true' }), s]); });
      var liveStep = el('p', { class: 'sa-sr-only', 'aria-live': 'polite' });
      stage.innerHTML = '';
      stage.appendChild(el('div', { class: 'sa-progress' }, [el('h3', { text: 'Auditing ' + (url.value.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '') || 'your brand') + '…' }), liveStep, el('ul', { class: 'sa-steps' }, items)]));
      var k = 0;
      items[0].className = 'sa-now';
      items[0].setAttribute('aria-current', 'step');
      liveStep.textContent = stepLabels[0];
      timer = setInterval(function () {
        if (k < items.length - 1) {
          items[k].className = 'sa-done';
          items[k].removeAttribute('aria-current');
          k++;
          items[k].className = 'sa-now';
          items[k].setAttribute('aria-current', 'step');
          liveStep.textContent = stepLabels[k];
        }
      }, 2600);
      stage.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    function stopProgress() { clearInterval(timer); timer = null; }

    /* ---------------- submit ---------------- */
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      err.textContent = '';
      [url, name, email].forEach(function (i) { i.removeAttribute('aria-invalid'); });
      var problem = null;
      if (!url.value.trim()) problem = [url, 'Add the brand\'s website address, for example yourbrand.com.'];
      else if (!name.value.trim()) problem = [name, 'Add your name so we know who the report is for.'];
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) problem = [email, 'That email address doesn\'t look right. Check it and try again.'];
      if (problem) { problem[0].setAttribute('aria-invalid', 'true'); problem[0].focus(); err.textContent = problem[1]; return; }

      var fd = new FormData(form);
      files.forEach(function (f) { fd.append('posts[]', f, f.name); });
      run.disabled = true;
      setRun('Auditing…');
      showProgress(files.length > 0);
      var OFFLINE = 'The audit engine isn\'t connected yet, so we can\'t scan this site right now. Tap “See an example audit” to preview what a report looks like, or book a free call and we\'ll audit it by hand.';
      function showError(msg) {
        stopProgress();
        stage.innerHTML = '';
        err.textContent = msg;
        err.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      function offlineError() { var e = new Error(OFFLINE); e.offline = true; return e; }
      /* Engine 1: the Struq Worker + browser engine (works on any host with internet). */
      function viaWorker() {
        var W = String(window.STRUQ_AUDIT_WORKER || '').trim();
        if (!W || !window.StruqAuditEngine) return Promise.reject(offlineError());
        return window.StruqAuditEngine.run(new FormData(form), files, W);
      }
      /* Engine 2: brand-audit/engine.php on PHP hosting. */
      function viaPhp() {
        return fetch(ENGINE, { method: 'POST', body: fd }).catch(function () { throw offlineError(); }).then(function (r) {
          return r.text().then(function (txt) {
            var data = null;
            try { data = JSON.parse(txt); } catch (e) { data = null; }
            /* Only a reply shaped like the Struq engine's ({ ok: true|false, ... }) counts as an answer.
               Anything else means the engine isn't behind this page (static host, missing PHP). */
            if (!data || typeof data !== 'object' || typeof data.ok !== 'boolean') throw offlineError();
            return data;
          });
        });
      }
      viaWorker()
        .catch(function (x) {
          if (!(x && x.offline)) throw x;
          /* Worker didn't answer: try the PHP engine. If that isn't there either, report the Worker's real problem. */
          return viaPhp().catch(function (y) { throw (x.reason ? x : y); });
        })
        .then(function (data) {
          stopProgress();
          if (!data.ok) {
            var msg = typeof data.error === 'string' && data.error.trim() ? data.error : 'Something went wrong with that audit. Please try again in a minute.';
            showError(msg); return;
          }
          render(data, false);
        })
        .catch(function (x) {
          if (x && x.offline) {
            if (navigator.onLine === false) return showError('You seem to be offline. Check your internet connection and try again.');
            if (x.reason === 'network') return showError('We couldn\'t reach the audit engine. Check your internet connection. If you use an ad or privacy blocker, allow this page, then try again.');
            if (x.reason === 'timeout') return showError('The audit engine took too long to answer. Please try again in a minute.');
            if (x.reason === 'http') return showError('The audit engine had a problem (error ' + (x.status || '?') + '). Please try again in a minute.');
            return showError(x.message);
          }
          showError('We couldn\'t reach the audit engine. Check your internet connection and try again.');
        })
        .then(function () { run.disabled = false; setRun('Audit My Brand'); });
    });
    exampleBtn.addEventListener('click', function () { render(EXAMPLE, true); });
    try {
      var pre = new URLSearchParams(location.search).get('url');
      if (pre) { url.value = pre.slice(0, 200); setTimeout(function () { form.scrollIntoView({ behavior: 'smooth', block: 'center' }); name.focus({ preventScroll: true }); }, 400); }
    } catch (e) {}
    if (location.hash === '#example') setTimeout(function () { render(EXAMPLE, true); }, 300);

    /* ---------------- report ---------------- */
    function render(r, isExample) {
      var body = el('div', { class: 'sa-body' });

      // headline
      var top = el('div', null, [
        el('p', { class: 'sa-tag', text: 'Brand audit report' }),
        el('h3', { class: 'sa-h', text: r.headline }),
        el('div', { class: 'sa-chips' }, [el('span', { text: 'Page: ' + (r.brand.url.replace(/^https?:\/\/[^/]+/, '') || '/') }), el('span', { text: '5 levels checked' }), el('span', { text: r.checks.total + ' checks' })].concat(r.posts ? [el('span', { text: r.posts + ' post' + (r.posts === 1 ? '' : 's') + ' reviewed' })] : [])),
        el('p', { class: 'sa-summary', text: r.summary })
      ]);
      if (isExample) top.appendChild(el('p', { class: 'sa-example', text: 'This is an example audit for a fictional coffee brand. Enter your own website above to get yours.' }));
      if (r.note) top.appendChild(el('p', { class: 'sa-example', text: r.note }));
      body.appendChild(top);

      // three numbers
      var st = r.status === 'Locked' ? 'pass' : r.status === 'Drifting' ? 'warn' : 'fail';
      body.appendChild(el('div', { class: 'sa-stats' }, [
        el('div', { class: 'sa-stat' }, [el('small', { text: 'Overall score' }), el('div', { class: 'sa-num', html: r.overall + ' <em>/100</em>' }), el('span', { class: 'sa-pill ' + tone(st), text: r.status })]),
        el('div', { class: 'sa-stat' }, [el('small', { text: 'Weakest level' }), el('div', { class: 'sa-num', html: (r.weakest ? r.weakest.score : '–') + ' <em>/10</em>' }), el('span', { text: r.weakest ? r.weakest.name : 'None' })]),
        el('div', { class: 'sa-stat' }, [el('small', { text: 'Checks passed' }), el('div', { class: 'sa-num', html: r.checks.passed + ' <em>/' + r.checks.total + '</em>' }), el('span', { text: 'Measured on the live site' })])
      ]));

      // brand DNA we found
      var logoBox = el('div', { class: 'sa-logo', style: r.brand.logo && /^#[0-9A-F]{6}$/i.test(r.brand.logoBg || '') ? 'background:' + r.brand.logoBg : null }, [r.brand.logo ? el('img', { src: r.brand.logo, alt: r.brand.name + ' logo', referrerpolicy: 'no-referrer', onerror: function () { this.replaceWith(el('span', { text: r.brand.name })); } }) : el('span', { text: r.brand.name })]);
      body.appendChild(el('div', null, [
        el('p', { class: 'sa-tag', text: 'What we found on the site' }),
        el('div', { class: 'sa-dna' }, [
          el('div', null, [el('small', { text: 'Logo' }), logoBox]),
          el('div', null, [el('small', { text: 'Brand colours' }), (r.palette.length || (r.neutrals || []).length) ? el('div', { class: 'sa-swatches' }, r.palette.map(function (h, i) {
            var from = (r.paletteSources && r.paletteSources[i]) || [], names = { logo: 'Logo', brandfetch: 'Brandfetch', posts: 'Posts', site: 'Website' };
            return el('span', null, [el('i', { style: 'background:' + h, 'aria-hidden': 'true' }), el('span', { class: 'sa-sw-txt' }, [h, from.length ? el('em', { class: 'sa-from', text: from.map(function (k) { return names[k]; }).join(' · ') }) : null])]);
          }).concat((r.neutrals || []).map(function (h) { return el('span', null, [el('i', { style: 'background:' + h, 'aria-hidden': 'true' }), el('span', { class: 'sa-sw-txt' }, [h, r.paletteSources ? el('em', { class: 'sa-from', text: 'Neutral' }) : null])]); }))) : el('span', { class: 'sa-none', text: 'No clear brand colours found' })]),
          el('div', null, [el('small', { text: 'Typefaces' }), r.fonts.length ? el('div', { class: 'sa-fonts' }, r.fonts.map(function (f) { return el('span', { text: f }); })) : el('span', { class: 'sa-none', text: 'System fonts only' })])
        ]),
        r.source ? el('p', { class: 'sa-source', text: (r.source.redirected ? r.source.redirected.from + ' sends visitors to ' + r.source.redirected.to + ', so that is the site we audited. ' : '')
          + (r.source.colourFrom
            ? 'Brand colours come only from ' + [r.source.colourFrom.logo === 'colour' ? 'the logo' : (r.source.colourFrom.logo === 'mono' ? 'the logo (black, white or grey, so it adds no colour)' : 'the logo (we couldn\'t read its colours)'), r.source.colourFrom.posts ? 'your ' + r.source.colourFrom.posts + ' uploaded post' + (r.source.colourFrom.posts === 1 ? '' : 's') : 'your posts (add some under "Sharpen your score")', 'the website\'s ' + r.source.colourFrom.site].concat(r.source.colourFrom.brandfetch === 'yes' ? ['Brandfetch\'s record of the brand'] : []).reduce(function (t, x, i, all) { return t + (i === 0 ? '' : (i === all.length - 1 ? ' and ' : ', ')) + x; }, '') + '. A colour counts if it is in the logo' + (r.source.colourFrom.brandfetch === 'yes' ? ' or Brandfetch' : '') + ', or in both the posts and the website. Photos and decorative graphics are ignored. Typefaces are the ones the visible text uses, and the logo is found by where it sits.'
            : (r.source.rendered
              ? 'We drew ' + r.source.host + '\'s homepage the way a visitor sees it and measured it.'
              : 'Everything above was read from ' + r.source.host + '\'s own page' + (r.source.styleFiles ? ' and ' + r.source.styleFiles + ' of its style file' + (r.source.styleFiles === 1 ? '' : 's') : '') + '.'))
          + ' Third-party widgets, cookie banners and code libraries are left out.' }) : null
      ]));

      // five levels
      body.appendChild(el('div', null, [
        el('p', { class: 'sa-tag', text: 'Scores by level' }),
        el('div', { class: 'sa-levels' }, r.levels.map(function (l, i) {
          var sc = l.score === null
            ? el('div', { class: 'sa-score' }, [el('b', { html: '– <em>/10</em>' }), el('br'), el('button', { type: 'button', class: 'sa-link', text: 'Answer 4 questions', onclick: function () { more.open = true; root.querySelector('#' + id('q-assets')).focus(); form.scrollIntoView({ behavior: 'smooth', block: 'center' }); } })])
            : el('div', { class: 'sa-score' }, [el('b', { html: l.score + ' <em>/10</em>' }), el('div', { class: 'sa-meter sa-m-' + scoreTone(l.score), 'aria-hidden': 'true' }, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (k) { return el('i', { class: k < l.score ? 'on' : '' }); }))]);
          return el('div', { class: 'sa-level' }, [
            el('span', { class: 'sa-lvn', text: String(i + 1) }),
            el('div', null, [el('h4', null, [l.name, el('small', { text: l.weight + '%' })]), el('p', { text: l.verdict })]),
            sc
          ]);
        }))
      ]));

      // findings
      if (r.findings && r.findings.length) body.appendChild(el('div', null, [
        el('p', { class: 'sa-tag', text: 'What we found' }),
        el('div', { class: 'sa-find' }, r.findings.map(function (f) { return el('article', null, [el('h5', { text: f.title }), el('p', { text: f.detail }), f.evidence ? el('small', { text: f.evidence }) : null]); }))
      ]));

      // fix first
      if (r.fix_first && r.fix_first.length) body.appendChild(el('div', null, [
        el('p', { class: 'sa-tag', text: 'What to fix, in order' }),
        el('ol', { class: 'sa-fix' }, r.fix_first.map(function (f, i) { return el('li', null, [el('b', { text: (i < 9 ? '0' : '') + (i + 1) }), el('span', { text: f })]); }))
      ]));

      // brand effect (AI review only)
      if (r.effect) body.appendChild(el('div', null, [
        el('p', { class: 'sa-tag', text: 'Brand effect' }),
        el('div', { class: 'sa-effect' }, [['Recognition', r.effect.recognition], ['Distinctiveness', r.effect.distinctiveness], ['Clarity', r.effect.clarity], ['Perceived quality', r.effect.quality], ['Impression', r.effect.impression]].map(function (p) { return el('div', null, [el('small', { text: p[0] }), el('b', { text: p[1] || '–' })]); }))
      ]));

      // every measurement
      body.appendChild(el('div', null, [
        el('p', { class: 'sa-tag', text: 'What we measured' }),
        el('div', { class: 'sa-measured' }, r.levels.filter(function (l) { return l.checks.length; }).map(function (l, i) {
          var passed = l.checks.filter(function (c) { return c.status === 'pass'; }).length;
          var d = el('details', null, [
            el('summary', null, [l.name, el('span', null, [passed + '/' + l.checks.length + ' passed', el('span', { class: 'sa-plus', 'aria-hidden': 'true' })])]),
            el('ul', null, l.checks.map(function (c) { return el('li', null, [el('span', { class: 'sa-pill ' + tone(c.status), text: word(c.status) }), el('span', { text: c.label }), el('em', { text: c.value })]); }))
          ]);
          if (i === 0) d.open = true;
          return d;
        }))
      ]));

      // actions
      body.appendChild(el('div', { class: 'sa-actions' }, [
        iconBtn('a', 'Book a Free Call', { href: callHref }),
        el('button', { type: 'button', class: 'wpr-btn btn-white', text: 'Audit Another Brand', onclick: function () { form.reset(); files = []; drawThumbs(); stage.innerHTML = ''; history.replaceState(null, '', location.pathname); form.scrollIntoView({ behavior: 'smooth', block: 'start' }); url.focus({ preventScroll: true }); } }),
        el('button', { type: 'button', class: 'wpr-btn btn-white', text: 'Download PDF', onclick: function () { window.print(); } }),
        el('a', { class: 'wpr-btn btn-white', href: DM_LINK, target: '_blank', rel: 'noopener', text: 'DM Vault to Lock' })
      ]));
      body.appendChild(el('p', { class: 'sa-note', text: r.ai ? 'Measured checks plus an AI review of the site, its share image and your posts. A Struq strategist reviews every audit.' : 'Every score above comes from checks measured on the live site and your answers. A Struq strategist reviews every audit.' }));

      var report = el('section', { class: 'sa-report', 'aria-label': 'Brand audit report', tabindex: '-1' }, [
        el('span', { class: 'square-shape top-left', 'aria-hidden': 'true' }), el('span', { class: 'square-shape top-right', 'aria-hidden': 'true' }), el('span', { class: 'square-shape bottom-left', 'aria-hidden': 'true' }), el('span', { class: 'square-shape bottom-right', 'aria-hidden': 'true' }),
        el('div', { class: 'sa-bar' }, [el('span', null, ['Brand audit / ', el('b', { text: r.brand.host })]), el('span', { text: 'Checked ' + r.brand.checked })]),
        body
      ]);
      stage.innerHTML = '';
      stage.appendChild(report);
      report.scrollIntoView({ behavior: 'smooth', block: 'start' });
      report.focus({ preventScroll: true });
    }
  }

  /* ---------------- example report (fictional brand) ---------------- */
  var EXAMPLE = {
    ok: true, ai: true, posts: 6, note: '',
    brand: { name: 'Okra Coffee', host: 'okracoffee.example', url: 'https://okracoffee.example/', checked: '30 Nov 2026', logo: '' },
    overall: 64, status: 'Drifting', weakest: { name: 'Brand Control', score: 4 }, checks: { passed: 13, total: 25 },
    headline: 'Okra Coffee has a warm, memorable mark, but its posts and website now look like two different brands.',
    summary: 'The logo and the green are strong and easy to recall. Five people post from scratch, so colours and type have drifted on social.',
    palette: ['#1F6B4A', '#E8A33D', '#C0392B', '#2E86DE'], neutrals: ['#F4EFE6', '#1B1B1B'], fonts: ['Fraunces', 'Inter', 'Poppins'],
    levels: [
      { id: 'L1', name: 'Visual Foundation', weight: 25, score: 7, verdict: 'The leaf mark and deep green are distinctive, but red and blue have crept in beside them.', checks: [
        { label: 'Logo on the site', status: 'pass', value: 'Found' }, { label: 'Logo file type', status: 'pass', value: 'SVG' }, { label: 'Browser tab icon', status: 'pass', value: 'Set' },
        { label: 'Phone home-screen icon', status: 'warn', value: 'Missing' }, { label: 'Brand colours in use', status: 'warn', value: '4 colour families' },
        { label: 'Near-duplicate colours', status: 'pass', value: 'None' }, { label: 'Typefaces in use', status: 'warn', value: '3 families' }, { label: 'Image descriptions', status: 'fail', value: '4/19' }] },
      { id: 'L2', name: 'Visual System', weight: 20, score: 6, verdict: 'The website follows a grid; the posts don\'t share a template.', checks: [
        { label: 'One main headline', status: 'pass', value: '1' }, { label: 'Section headings', status: 'pass', value: '6' }, { label: 'Icon libraries', status: 'pass', value: '1' },
        { label: 'Post tone consistency', status: 'warn', value: 'Mixed' }, { label: 'Post formats', status: 'fail', value: '2/6 same shape' }, { label: 'Design templates', status: 'fail', value: 'None' }] },
      { id: 'L3', name: 'Brand Application', weight: 20, score: 7, verdict: 'Links share well, but only half the posts use the website\'s colours.', checks: [
        { label: 'Name used consistently', status: 'pass', value: '4/4 places' }, { label: 'Share image', status: 'pass', value: 'Set' }, { label: 'Link preview tags', status: 'warn', value: '3/4' },
        { label: 'Search description', status: 'pass', value: '142 characters' }, { label: 'Social profiles linked', status: 'pass', value: 'Instagram, TikTok' },
        { label: 'Clear next step', status: 'pass', value: 'Order Online, Visit Us' }, { label: 'Secure connection', status: 'pass', value: 'HTTPS' }, { label: 'Posts match website colours', status: 'fail', value: '3/6 posts' }] },
      { id: 'L4', name: 'Brand Control', weight: 20, score: 4, verdict: 'No guidelines and five people posting means every new piece is a fresh guess.', checks: [
        { label: 'Master logo files', status: 'warn', value: 'Shared folder' }, { label: 'People posting', status: 'fail', value: '4+ people' },
        { label: 'Brand guidelines', status: 'fail', value: 'None' }, { label: 'Template system', status: 'fail', value: 'None' }] },
      { id: 'L5', name: 'Brand Effect', weight: 15, score: 7, verdict: 'The headline is clear and the mark is recognisable; the drift on social is what dulls it.', checks: [
        { label: 'Headline says what you do', status: 'pass', value: '“Small-batch coffee, roasted in Lagos”' }, { label: 'Recognisable at a glance', status: 'warn', value: 'Logo · icon · name 4/4' }] }
    ],
    findings: [
      { title: 'Posts and website use different colours', detail: 'Three of six posts lead with red or blue, which the website never uses. Followers meet a different brand on each channel.', evidence: 'Brand Application: 3/6 posts match' },
      { title: 'Five people, no template', detail: 'Each person starts from a blank canvas, so layouts and type change from post to post.', evidence: 'Brand Control: 4+ people, no templates' },
      { title: 'A third typeface on social', detail: 'Poppins appears in posts and some buttons on top of Fraunces and Inter.', evidence: 'Visual Foundation: 3 families' }
    ],
    fix_first: ['Lock the palette to green and amber, and remove red and blue from posts and site.', 'Build six locked Canva templates and route every post through one approver.', 'Write two pages of guidelines: logo, colours, type and three do/don\'t examples.'],
    effect: { recognition: 'High', distinctiveness: 'Medium', clarity: 'Clear', quality: 'Solid', impression: 'Warm, local' }
  };

  function boot() { Array.prototype.forEach.call(document.querySelectorAll('[data-sa]'), mount); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
