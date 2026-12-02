# Struq Brand Audit

A free, open-source engine that audits how consistently a brand shows up online. Give it a website (and, optionally, a few Instagram posts or flyers) and it measures the brand's colours, type and logo use, then scores how well they hold together.

Built by [Struq Studio](https://struq-audit.vercel.app), a brand strategy and governance studio in Lagos, Nigeria. It runs live on our site.

## Why it exists

Small businesses, NGOs and clinics rarely have a brand manager. Their website, flyers and social posts drift apart, and nobody can say exactly where. Paid brand-audit tools are built for large companies and priced for them. This engine gives anyone a measured, honest report for free.

## What it does

- **Checks the site is real first.** It spots parked domains, placeholder pages, domains that don't exist, and sites that only render with JavaScript, instead of auditing a "for sale" page.
- **Takes colours only from real brand sources:** the logo, Brandfetch (optional), uploaded posts and the website itself. A colour counts as a brand colour only if it's in the logo or Brandfetch, or appears in both the posts and the site. Every swatch says where it came from.
- **Measures, rather than guesses.** It renders the fetched page in a sandboxed iframe (no scripts) and reads the computed styles of buttons, links, headings and the header: colours, fonts and logo position.
- **Optional AI review.** With an Anthropic API key, Claude reads the site's words and uploaded posts and writes brand-specific findings. Without a key, every score comes from the measured checks.
- **Fair use is built in.** There's a per-visitor hourly limit, and only finished reports count towards it.

## How it's built

```
client/                      runs in the visitor's browser
  struq-audit-engine.js      renders the page, measures colours/type/logo, builds the palette and scores
  struq-audit.js             the report UI
  struq-audit-config.js      points the client at your server
server/vercel/               Vercel serverless edition (live)
  lib/engine.js              fetches and vets the site, Brandfetch lookup, logo fetch, rate limit, leads
  api/*.js                   /api/site  /api/images  /api/finish  /api/health
server/cloudflare-worker/    the same engine as a Cloudflare Worker
example/index.html           a minimal page that embeds the audit
docs/how-it-works.md         vetting codes, measurement, the colour rule, scoring
```

The server only fetches public pages. It refuses private network addresses and URLs with credentials. Keys live in environment variables and never reach the browser.

## Run your own

1. Deploy `server/vercel` as a Vercel project, or `server/cloudflare-worker` as a Worker (see `SETUP.txt`).
2. Optional environment variables: `ALLOWED_ORIGINS`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `BRANDFETCH_API_KEY`, `RESEND_API_KEY`, `NOTIFY_EMAIL`, `FROM_EMAIL`, `AUDITS_PER_HOUR`.
3. Load `client/struq-audit.css` and the `client/` scripts on your page, and set `STRUQ_AUDIT_WORKER` to your endpoint (see `example/index.html`).

## Status

This is young (released December 2026). Issues and pull requests are welcome (see [CONTRIBUTING.md](CONTRIBUTING.md)), especially:

- better logo detection;
- more parked-domain patterns;
- accessibility checks on the report itself.

## License

MIT, © Emmanuel Akindele · Struq Studio
