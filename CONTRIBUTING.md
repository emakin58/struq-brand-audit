# Contributing

Thanks for helping. This project is small and new, so every issue and pull request gets read.

## Good places to start

- **Parked-domain patterns:** if the audit scores a "domain for sale" page, open an issue with the URL. The patterns live in `PARKED_HOSTS`, `PARKED_URL` and `PARKED_TEXT` in `server/vercel/lib/engine.js`.
- **Logo detection:** if the wrong image is picked as the logo, share the site (and what the logo actually is).
- **Wrong colours:** if a swatch in the report isn't really a brand colour, include the report's source labels.

## Making a change

1. Fork the repo and create a branch.
2. `server/vercel/lib/engine.js` and `server/cloudflare-worker/worker.js` are the **same file**. Edit one and copy it to the other.
3. Test with a few real sites, including at least one parked domain and one JavaScript-only site.
4. Open a pull request describing what changed and which sites you tried.

## Principles

- Measure, don't guess. If the engine can't tell, it should say so rather than invent a result.
- No keys in client code, ever.
- Keep the report readable by people who aren't designers.

## Running the offline fixtures

The fixture suite uses Node.js 22 or later and Chromium:

```sh
npm ci
npx playwright install chromium
npm test
```

The tests stub remote requests and use synthetic saved HTML. They exercise the
`/site` verdicts against both server builds and check the client report in an
offline browser. Browser installation is only required for initial setup.
