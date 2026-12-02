# How the audit works

An audit has two halves. The **server** fetches and vets the page, because browsers can't read other sites. The **client** measures the page in the visitor's own browser, so the heavy work costs nothing to host.

## 1. Vetting: is this a real brand website?

Before anything is scored, `vet()` in `server/vercel/lib/engine.js` checks the page and returns one of these codes instead of a report:

| Code | Meaning |
|---|---|
| `parked` | A "domain for sale" or holding page (known parking hosts, URLs and wording) |
| `nodomain` | The domain doesn't exist (checked over DNS-over-HTTPS) |
| `nosite` | The domain is registered but has no website connected |
| `notfound` | The page answered 404 or 410 |
| `blocked` | The site refuses automated requests (401, 403, 429, 503) |
| `down` | A server error (5xx) |
| `unreachable` | The site couldn't be opened at all |
| `nothtml` | The address doesn't serve a web page |
| `placeholder` | "Coming soon", "under construction" and similar |
| `jsonly` | The page is built entirely by JavaScript, so there's nothing to read without running it |
| `empty` | Too few words to audit a brand |

Meta-refresh and tiny JavaScript redirects are followed first, so a site that bounces to its real home page isn't rejected. Only audits that pass vetting count towards the hourly fair-use limit.

## 2. Measuring the page

The client renders the fetched HTML in a sandboxed iframe: same origin, **no scripts**. It then reads the computed styles of the elements that carry a brand:

- buttons and calls to action;
- links;
- headings;
- the header and its background.

From those it takes:
- **colours**, weighted by how much of the screen they cover (nested backgrounds are normalised so they aren't counted twice);
- **typefaces**, the first non-system face in each font stack;
- **the logo**, scored by position, size, file name and alt text. Its own colours are read from the image, and SVG logos are measured directly.

## 3. The colour rule

Colours come only from real brand sources, never from whatever happens to be on the page:

| Source | Where it comes from |
|---|---|
| Logo | Pixels of the detected logo image |
| Brandfetch | Optional `BRANDFETCH_API_KEY`; looked up by domain, cached for 24 h |
| Posts | Instagram posts or flyers the visitor uploads |
| Website | The measured brand elements above |

A colour family counts as a **brand colour** if it appears in the logo or in Brandfetch, or in **both** the posts and the website. A colour found in only one of posts or website is treated as incidental. Each swatch in the report is labelled with its sources, so the reader can see why it's there.

## 4. Scoring

The report scores five levels of consistency from the measured facts plus four optional self-assessment questions (where the logo lives, how many people post, guidelines, templates). With `ANTHROPIC_API_KEY` set, Claude also reads the page text, share image and uploaded posts, and writes brand-specific findings. Without it, every score comes from measured checks only.

## Safety

- The server fetches public `http(s)` URLs only. It refuses private and loopback addresses and URLs with credentials, and caps response size and time.
- Keys live in environment variables and never reach the browser.
- The fetched page is rendered without scripts.
