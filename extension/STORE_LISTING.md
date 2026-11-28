# Chrome Web Store listing

Copy these into the [developer dashboard](https://chrome.google.com/webstore/devconsole) when you submit `sniff-test-<version>.zip`.

## Store listing

**Name** (from manifest): Sniff Test – Fake Review Checker for Google Maps

**Summary** (from manifest, 132 characters max): Spot fake Google Maps reviews: copied text, one-review accounts, sudden surges. 10 free scans, then go unlimited.

**Category:** Tools (or Shopping)

**Language:** English

**Description:**

> Before you book that restaurant, hotel or clinic, check whether its reviews pass the sniff test.
>
> Open any place on Google Maps, click Sniff Test, and a side panel reads the latest reviews and tells you how many look fake, and why:
>
> • Copied text: reviews with near-identical wording, a classic sign of paid reviews
> • One-review accounts: reviewers who have never reviewed anything else
> • Sudden surges: a burst of 5★ (or 1★) reviews in the same month
> • Too-perfect ratings: suspiciously flawless or polarised star patterns
> • Generic praise: short "Great service, highly recommend!" reviews with no details
>
> You get a trust score out of 100, the star rating with the suspicious reviews taken out, and every review annotated. Suspicious reviews are also marked right on Google Maps, and one click jumps to any review on the page.
>
> Sign in with Google and your first 10 scans are free, no card needed. After that, go unlimited (monthly or yearly, in USD or INR) or buy a pack of scans that never expires.
>
> Privacy first: Sniff Test only reads the tab you click it on, and only the reviews you choose to scan are sent for analysis. No ads, no tracking, and your browsing is never collected.
>
> Tip: sign in to Google in your browser. Google only shows a handful of reviews to signed-out visitors.
>
> These are clues, not proof. A flagged review can be genuine, and a clean score isn't a guarantee.
>
> Open source: github.com/anketghosh/sniff-test

**Website:** https://sniff-test-nine.vercel.app

**Support:** https://github.com/anketghosh/sniff-test/issues

## Privacy practices tab

**Single purpose:** Analyse the Google Maps reviews of the place open in the current tab and show how trustworthy they look.

**Permission justifications:**

| Permission | Justification |
|---|---|
| `activeTab` | Reads the reviews on the Google Maps tab where the user clicks the extension's button, and only that tab. |
| `scripting` | Injects the review reader into that tab after the click (no host permissions are requested). |
| `sidePanel` | Shows the analysis report next to the page. |
| `storage` | Saves the user's sign-in session and scan settings (number of reviews, sort order, marks on/off) locally. |
| `identity` | Runs "Sign in with Google" (chrome.identity.launchWebAuthFlow) so the user can have an account with free and paid scans. |

**Remote code:** No, I am not using remote code. All JavaScript is bundled in the package. (The extension calls our API with JSON; it never loads scripts.)

**Data usage:** tick these and describe them as below:
- **Personally identifiable information:** the user's email address, from Google sign-in, used for the account, the scan allowance and purchases.
- **Website content:** the public Google Maps reviews on the tab the user chooses to scan, sent to our server to produce the report. Review text isn't stored.

Leave everything else unticked (no browsing history, location, health, financial or authentication data; payments happen on Razorpay's own pages). Tick the three certifications (no selling, no unrelated use, no creditworthiness use).

**Payments disclosure:** the listing must say the extension has in-app purchases. Mention "10 free scans, then paid plans" in the description (done above).

**Privacy policy URL:** https://sniff-test-nine.vercel.app/privacy

## Graphics

| Asset | Size | Where |
|---|---|---|
| Icon | 128×128 | `icons/icon-128.png` (already in the zip) |
| Screenshots (1–5) | 1280×800 | `store/screenshot-*.png` |
| Small promo tile | 440×280 | `store/promo-small.png` |

Screenshots of the extension working on a real Google Maps page convert best. Once you have it installed, take one with the panel open and marks visible on Maps (signed in, so it reads plenty of reviews) and use it as the first screenshot.
