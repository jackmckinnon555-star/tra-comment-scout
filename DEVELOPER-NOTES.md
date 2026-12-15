# TRA Comment Scout — free build

Surfaces comments on Track Record Assets' social media showing **investment interest** — viewers asking about minimums, accreditation, deal flow, or how to invest.

The tool is locked to TRA's channels (defined in [shared/tra.ts](shared/tra.ts)). The SPA accepts no user-supplied handles or URLs.

## Free vs. paid platforms

This build runs at **$0/month** by using only free data sources. Three platforms work, three don't:

| Platform | Source | Reliability |
|---|---|---|
| **YouTube** | Official Data API v3 (free 10k units/day) | Solid |
| **TikTok** | tikwm.com unofficial public API (free) | Usually fine; occasional outages |
| **Twitter / X** | Nitter community mirrors (free) | Often broken; depends on instance availability |
| LinkedIn | — | Disabled. No reliable free path. |
| Instagram | — | Disabled. No reliable free path. |
| Facebook | — | Disabled. No reliable free path. |

If you want LinkedIn / Instagram / Facebook back, the previous Apify-based adapters are in git history at the v4 tag (~$1-4/day in Apify spend at typical caps).

## Stack

- Vite + React 19 + Tailwind + TanStack Query
- Netlify Functions + Background Function (`scan-background`, 15 min budget) + Scheduled Function (`scheduled-scan`, daily 13:00 UTC)
- Netlify Blobs for scans, schedules, seen-set (delta detection)
- LLM: Anthropic → Gemini (free) → Groq priority

## How it scores

1. **Fetch** per enabled platform: discover recent posts on TRA's channel, pull comments per post.
2. **Delta filter** (scheduled scans): drop comments already in the per-container seen-set.
3. **Keyword filter** — three buckets:
   - `strong` ("accredited investor", "how do I invest", "minimum investment", etc.) → score 78-92, skip LLM
   - `ambiguous` (finance vocabulary) → send to LLM
   - `reject` → drop
4. **LLM classification** (Gemini by default) scores ambiguous comments 0-100 with intent tags + reason.
5. **Rank** — sorted descending by score; UI defaults to ≥ 60.

## Setup

```bash
cp .env.example .env             # fill in YOUTUBE_API_KEY + GEMINI_API_KEY + BG_TOKEN
npm install --workspaces
npx netlify dev                  # local dev on :8888
```

Or local-only (no Netlify, no Blobs):

```bash
npm run worker:local-scan -- --platforms=youtube,tiktok --maxPosts=3 --maxComments=50
npm --workspace web run dev      # opens preview UI on :5178
```

## Daily schedules + email digests

The launcher's "Save schedule" panel saves a configuration that fires every day at 13:00 UTC. Each schedule has:
- An optional **email recipient list** (comma- or space-separated)
- A **notify threshold** (default 80) — email fires only if a comment scores ≥ threshold
- Delta detection automatically on (only NEW comments are classified)

Email routes through [Resend](https://resend.com) — free tier covers 100/day.

## Notes on the free scrapers

**TikTok via tikwm.com**: works reliably but rate-limited to ~1 request/sec. A 50-video scan takes ~60 seconds. The pipeline waits 600ms between requests to stay under the limit.

**Twitter / X via Nitter**: the dicey one. Twitter has been killing public Nitter instances throughout 2024-2025. The adapter tries a rotating list (`nitter.privacydev.net`, `nitter.poast.org`, etc.) and falls through to the next on failure. Update the `NITTER_INSTANCES` env var with fresh instances from https://github.com/zedeus/nitter/wiki/Instances when scans start failing.

## Verification

```bash
npm run worker:test-filter
npm run worker:local-scan -- --platforms=youtube --maxPosts=3
npm run worker:local-scan -- --platforms=tiktok --maxPosts=2
npx netlify dev
```
