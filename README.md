# In-Between The Cushions

[![CI](https://github.com/BUBBLYCOUCHSURFER/In-Between-The-Cushions/actions/workflows/ci.yml/badge.svg)](https://github.com/BUBBLYCOUCHSURFER/In-Between-The-Cushions/actions/workflows/ci.yml)

A 12-page short-form video platform demo — vertical scroll-snap feed, autoplaying clips, **For You** / **Following** sections, a client-side upload flow, and a creator earnings dashboard.

Dark theme, acid-lime accent, sticky bottom navigation on mobile and a sidebar on desktop.

> **This is a demonstration build.** The feed uses sample stock footage. Uploads, likes, comments, follows and all earnings figures live only in your browser (localStorage + IndexedDB). No server, database or payment processor is connected, and no real money can be earned or withdrawn.

---

## Run it

Requires **Node.js 18+**. No dependencies to install.

```bash
git clone https://github.com/BUBBLYCOUCHSURFER/In-Between-The-Cushions.git
cd In-Between-The-Cushions
npm start
```

Then open **http://localhost:3000**.

### Live site

GitHub Pages serves the repository root:

**https://bubblycouchsurfer.github.io/In-Between-The-Cushions/**

Every page is reachable from there — for example
[`/feed.html`](https://bubblycouchsurfer.github.io/In-Between-The-Cushions/feed.html).

Because Pages serves from a **subpath** (`/In-Between-The-Cushions/`), every link and asset
reference in this repo is **relative**. A root-relative path such as `/feed.html` would work on
localhost and 404 in production — `scripts/check-site.mjs` fails the build if one is introduced.

To use a different port:

```bash
PORT=8080 npm start
```

That is the whole setup — the eight sample clips are committed, so a fresh clone runs immediately with no install and no download step.

If the clips are ever missing (a partial clone, or you deleted them), `npm run setup` re-fetches them. You can also drop your own 9:16 clips into `videos/` as `v1.mp4` … `v8.mp4` and the feed picks them up with no code changes.

### Why a server instead of opening the file?

You *can* double-click `index.html`, but the feed loads `.mp4` files and the upload flow writes to IndexedDB. Both behave inconsistently under the `file://` protocol, so `serve.mjs` is included — a ~100-line zero-dependency static server with byte-range support so video seeking and autoplay stay smooth.

Any static host works too (GitHub Pages, Netlify, Vercel, nginx). Just serve the repository root.

---

## Pages

| Page | What it is |
| --- | --- |
| `index.html` | Landing page — the pitch, the three revenue streams, the feed preview |
| `feed.html` | The vertical feed. For You / Following, autoplay on scroll, like / comment / share / save |
| `discover.html` | Search, trending sounds, hashtag cloud, creator directory |
| `upload.html` | Client-side upload — drag a video, pick a cover frame, caption, up to 8 tags, visibility |
| `dashboard.html` | Creator earnings — balance, views, watch time, RPM, tips, payout breakdown |
| `profile.html` | Creator channel — videos, saved, about, follower and earnings stats |
| `earn.html` | How the money works, in full |
| `creator-program.html` | The Creator Program tiers and requirements |
| `guidelines.html` | Community Guidelines |
| `legal.html` | Terms of Service and Privacy (tabbed) |
| `about.html` | About In-Between The Cushions |
| `contact.html` | Contact form (saves locally, no backend) |

---

## Structure

```
.
├── index.html              # landing
├── feed.html               # vertical feed
├── discover.html           # search + trends
├── upload.html             # upload flow
├── dashboard.html          # earnings
├── profile.html            # creator channel
├── earn.html               # revenue model
├── creator-program.html    # creator program
├── guidelines.html         # community guidelines
├── legal.html              # terms + privacy
├── about.html              # about
├── contact.html            # contact
├── styles.css              # all styling — design tokens at the top
├── app.js                  # all behaviour — feed, upload, dashboard, nav
├── serve.mjs               # zero-dependency static server
├── fetch-media.mjs         # re-downloads the sample clips if they go missing
├── scripts/
│   └── check-site.mjs      # HTML lint + internal/external link checker
├── .github/workflows/
│   └── ci.yml              # CI: lint, link check, serve-and-fetch every page
├── .nojekyll               # tells Pages to serve files as-is
├── package.json
├── videos/                 # 8 sample clips (720×1280) + poster frames
└── images/                 # creator avatars
```

There is no build step. `styles.css` and `app.js` are plain files loaded directly by every page.

---

## How it works

**Navigation.** `app.js` builds the sidebar and the mobile bottom nav from a single `NAV_ITEMS` / `SIDE_ITEMS` config, marking the active item from each page's `<body data-page="…">`. Add a page by adding one entry to those arrays.

**The feed.** Each clip is an `<article class="reel">` inside a scroll-snap container. An `IntersectionObserver` at a 0.6 threshold plays the reel that is more than 60% visible and pauses the rest, so only one video ever runs. `feed.html?v=v3` deep-links to a specific clip.

**For You vs Following.** `Following` filters the same video list down to creators in the `following` list in localStorage (plus your own uploads). Following someone from the feed rail updates it immediately.

**Uploads.** The file is validated (video type, ≤120 MB), previewed via `URL.createObjectURL`, and six cover frames are grabbed with a canvas seek. On submit the blob goes into IndexedDB and the metadata into localStorage, so an upload survives a page reload. Your upload appears at the top of For You with a visibility badge.

**Earnings.** All figures are seeded demo numbers. The dashboard computes a balance from views × RPM + tips − paid out, and the withdraw button simulates a payout (with the $50 minimum enforced). Nothing leaves the browser.

**Design tokens.** Colours, spacing and radii are CSS custom properties at the top of `styles.css` — change `--accent` to re-skin the whole site.

---

## Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request to `main`:

1. **`node scripts/check-site.mjs`** — HTML lint and internal link check.
   Verifies doctype, `lang`, charset, viewport, `<title>`, balanced tags, unique ids,
   `alt` text on every image, in-page anchors, and that every `href`/`src`/`poster`
   resolves to a real file. Rejects root-relative paths (they break on the Pages subpath).
2. **`node scripts/check-site.mjs --external`** — HEAD-checks the Google Fonts links.
   A 404/410 fails; a timeout or 5xx only warns, so network flakiness cannot redden a build.
3. **Serve-and-fetch** — boots `serve.mjs`, then asserts all 12 pages, `styles.css`,
   `app.js`, a sample clip and an avatar return `200`, and that a `Range` request on a
   video returns `206` (video seeking depends on it).

Run the same checks locally:

```bash
npm run check          # lint + internal links
npm run check:links    # also check external links
```

---

## Custom domain

The repository is **ready** for a custom domain but **no domain is configured yet** — there is
deliberately no `CNAME` file, because a `CNAME` containing a domain that does not exist would
break the Pages build.

When you have a domain, the whole change is two steps:

**1. Add the `CNAME` file.** Create a file named `CNAME` at the repository root containing
exactly one line — your domain, no protocol, no trailing slash:

```
www.yourdomain.com
```

**2. Point DNS at GitHub Pages.** At your registrar:

| Host | Type | Value |
| --- | --- | --- |
| `www` | `CNAME` | `bubblycouchsurfer.github.io` |
| `@` (apex) | `A` | `185.199.108.153` |
| `@` (apex) | `A` | `185.199.109.153` |
| `@` (apex) | `A` | `185.199.110.153` |
| `@` (apex) | `A` | `185.199.111.153` |

If you use an apex domain (`yourdomain.com` rather than `www.yourdomain.com`), the four `A`
records are what make it work; GitHub also publishes `AAAA` records for IPv6
(`2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153`).

Then in **Settings → Pages**, set the custom domain and tick **Enforce HTTPS** once the
certificate is issued (usually within an hour of DNS propagating).

> **Note on the subpath.** With a custom domain the site is served from the domain root, not
> `/In-Between-The-Cushions/`. Every link in this repo is already relative, so nothing breaks —
> that is exactly why the checker rejects root-relative paths.

---

## Notes on the demo

- Sample footage is from [Mixkit](https://mixkit.co/) and is used under its free licence.
- The contact form and the upload flow both say plainly that nothing is sent anywhere. That is accurate — there is no backend.
- A real version of this needs a video pipeline (transcode + CDN), a moderation queue, identity verification, tax reporting and a payment processor. None of those are here.

## Licence

MIT — see [LICENSE](LICENSE). The sample video and image assets remain under their original licences.
