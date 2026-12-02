import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { chromium } from 'playwright';

import worker from '../server/cloudflare-worker/worker.js';
import vercel from '../server/vercel/lib/engine.js';

const origin = 'https://audit.example.com';
const site = 'https://northstar.example.com/';
const fixtures = [
  ['parked', 'parked'],
  ['placeholder', 'placeholder'],
  ['js-shell', 'jsonly'],
  ['empty', 'empty'],
  ['brand', null],
];

for (const [deployment, engine] of [['Worker', worker], ['Vercel', vercel]]) {
  for (const [fixture, code] of fixtures) {
    test(`${deployment} /site vets the ${fixture} fixture`, async (t) => {
      const html = await readFile(new URL(`fixtures/${fixture}.html`, import.meta.url), 'utf8');
      const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(html, {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }));
      const result = await engine.fetch(new Request(origin + '/site', {
        method: 'POST',
        body: JSON.stringify({ url: site }),
      }), {});
      const body = await result.json();

      assert.deepEqual(fetch.mock.calls.map(({ arguments: [url] }) => url), [site]);
      if (code) {
        assert.equal(result.status, 422);
        assert.equal(body.ok, false);
        assert.equal(body.code, code);
        assert.ok(body.error);
      } else {
        assert.equal(result.status, 200);
        assert.equal(body.ok, true);
        assert.equal(body.html, html);
        assert.equal(body.url, site);
      }
    });
  }
}

test('client measures rendered colours and labels them by source', async (t) => {
  const html = await readFile(new URL('fixtures/brand.html', import.meta.url), 'utf8');
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true });
  await context.route(origin + '/', (route) => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><html><body></body></html>',
  }));
  const page = await context.newPage();
  await page.goto(origin + '/');
  await page.addScriptTag({ path: fileURLToPath(new URL('../client/struq-audit-engine.js', import.meta.url)) });

  const { report, requests } = await page.evaluate(async ({ html, origin, site }) => {
    const requests = [];
    const replies = new Map([
      [origin + '/site', { ok: true, url: site, html, css: [] }],
      [origin + '/finish', { ok: true, ai: null }],
    ]);
    window.fetch = async (url, options) => {
      requests.push([url, options.method]);
      if (!replies.has(url)) throw new Error(`Unexpected request: ${url}`);
      return Response.json(replies.get(url));
    };
    const form = new FormData();
    form.set('url', site);
    const report = await window.StruqAuditEngine.run(form, [], origin);
    return { report, requests };
  }, { html, origin, site });

  assert.deepEqual(requests, [[origin + '/site', 'POST'], [origin + '/finish', 'POST']]);
  assert.equal(report.ok, true);
  assert.equal(report.brand.name, 'Northstar');
  assert.equal(report.source.rendered, true);
  assert.equal(report.ai, false);
  assert.deepEqual(report.palette, ['#214DB0']);
  assert.deepEqual(report.paletteSources, [['logo', 'site']]);
});
