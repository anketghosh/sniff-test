# Sniff Test for Chrome

Check the reviews of any Google Maps place without leaving the page. Open a place, click **Sniff Test** in the toolbar, and a side panel shows a trust score, the rating with the suspicious reviews taken out, and every review annotated. Suspicious reviews are marked right on Google Maps too.

- **10 free scans, then paid.** Users sign in with Google; after 10 scans they buy Pro (monthly or yearly, USD or INR) or a scan pack. See [docs/BILLING.md](../docs/BILLING.md).
- **No scraper costs.** It reads the reviews Google already shows the user, so there's no third-party API to pay for.
- **Private.** It only reads the tab you click it on; only the reviews you scan go to the server for analysis, never your browsing ([privacy policy](https://sniff-test-nine.vercel.app/privacy)).
- **Same engine as the website.** The panel uses `src/lib/analysis.ts` and the report components from the site, so both always agree.

## Install (until it's on the Chrome Web Store)

1. Build it (`npm ci && npm run build:extension`, see below), or unzip a `sniff-test-<version>.zip` from [Releases](https://github.com/anketghosh/sniff-test/releases) once one is published.
2. Open `chrome://extensions`, turn on **Developer mode** (top right) and click **Load unpacked**.
3. Pick the unzipped folder (or `extension/dist` if you built it).
4. Pin it: puzzle-piece menu → pin **Sniff Test**.

Works in Chrome 116+ and other Chromium browsers with side panels (Edge, Brave, Opera).

## Using it

1. Sign in to Google in that browser. Signed-out visitors only get about 5 reviews per place.
2. Open a place on Google Maps.
3. Click the Sniff Test button (or press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd>).
4. Choose how many reviews to read (50–400) and click **Sniff the reviews**.

The extension does what you would do by hand: it opens the Reviews tab, sorts by newest, scrolls the list until it has enough reviews, and expands "More". Keep the tab open while it works; bigger scans take longer.

## How it works

```
toolbar click ──► background.js ──► opens side panel + injects reader.js into that tab (activeTab)
                                          │
side panel (panel.js) ◄── port: progress, reviews ── reader.js reads Google's review cards
        │
        └── analyzeReviews() → report; sends marks back → reader.js adds "Sniff Test: sus" chips
```

| File | Role |
|---|---|
| `src/background.ts` | Opens the panel on toolbar click and injects the reader into that tab only |
| `src/reader.ts` | Runs in the Maps tab: finds the place, loads and reads review cards, draws marks |
| `src/panel/` | React side panel. Reuses `src/components/Results.tsx` and friends |
| `src/messages.ts` | Message types between panel and reader |
| `build.mjs` | esbuild + Tailwind CLI → `dist/`, optional zip |

**Permissions:** `activeTab` + `scripting` (read the tab you clicked on, nothing else), `sidePanel`, `storage` (session and settings), `identity` (Google sign-in). It has no host permissions, so it can't touch any site in the background.

**Accounts:** the panel signs in with Google through Supabase, sends the reviews it read to `/api/ext/analyze`, and the server spends one scan and returns the report. Payments open Razorpay in a new tab. Before building, copy `extension/.env.example` to `extension/.env` and fill in the Supabase URL and anon key. Full setup: [docs/BILLING.md](../docs/BILLING.md).

**Dates:** Maps only shows relative dates ("3 months ago"), so spike detection works month by month for the past year instead of day by day.

## Build

```bash
npm run build:extension
```

This writes `extension/dist`. Load that folder unpacked and click the reload icon on `chrome://extensions` after each rebuild.

```bash
npm run zip:extension
```

This builds `extension/sniff-test-<version>.zip` for the Web Store. Bump `version` in `manifest.json` before each upload.

To preview the panel without Chrome, serve `extension/dist` and open `panel.html?preview=done` (also `ready`, `scanning`, `connect`, `no-place`; add `&demo=bomb|polarised|organic`). Outside the extension it uses demo data.

## When Google changes Maps

Google's class names are obfuscated and change from time to time. Every selector is in `SEL` at the top of `src/reader.ts`, and each one has an attribute-based fallback (`data-review-id`, `role`, `aria-label`). If scans start returning nothing:

1. Open a place on Maps, open DevTools and inspect a review card.
2. Update the matching entry in `SEL`.
3. Rebuild, reload the extension and scan again.

## Publishing to the Chrome Web Store

See [STORE_LISTING.md](STORE_LISTING.md) for the listing text, permission justifications, privacy answers and screenshots.

1. Register at the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole). There's a one-time US$5 fee.
2. **New item** → upload the zip → fill in the listing from `STORE_LISTING.md` → submit for review (usually a few days).
3. Optional: the [Microsoft Edge Add-ons](https://partner.microsoft.com/dashboard/microsoftedge) store is free and takes the same zip.

## Limits

- Signed-out users see about 5 reviews. The panel warns about this.
- Checks are tuned for English. Other languages still get the copied-text, account and rating checks; the wording and date checks may miss things.
- It's a set of clues, not proof. A flagged review can be genuine.

Fonts: Fraunces, Bricolage Grotesque and Caveat (SIL Open Font License), bundled in `fonts/`.
