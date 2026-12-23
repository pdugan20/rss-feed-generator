# RSS Feed Generator

## Work modes

- Default to exploration for design iterations, prototypes, and small changes. Make focused edits directly; do not require a formal spec, separate plan, worktree, or TDD.
- Apply production rigor when the user explicitly asks to ship, harden, prepare a release, or use strict TDD. Match verification to risk and obey any stronger test requirements below.
- Ask before deployments, production-data changes, live service mutations, schema migrations, or security-rule changes.
- The Railway connection and CLI reach the live service. Reading status, logs and metrics is fine. Ask before you deploy, sign in, or change services, variables, domains or data, even if a skill says to go ahead.

Secure, whitelisted RSS feed generator with pluggable per-site extractors and
automatic daily updates. TypeScript/Fastify backend deployed on Railway.

## Common Commands

```bash
# Development
npm run dev              # Start dev server with tsx watch
npm run build            # Compile TypeScript to dist/
npm start                # Run compiled server (dist/server.js)

# Testing
npm test                 # Run test suite
npm run test:ci          # Run tests with coverage (CI mode)

# Code Quality
npm run verify           # Run CI checks (including ClaudeLint) and compile the build
npm run lint             # Run Oxlint
npm run lint:fix         # Auto-fix lint issues
npm run format           # Format code with Oxfmt
npm run format:check     # Check formatting without changes
npm run typecheck        # Type check the app and tests without emitting
```

TypeScript 7 builds and type checks the project. Oxlint lints it and Oxfmt formats it.

## Project Structure

```text
lib/
├── types.ts              # Shared interfaces (Article, FeedConfig, Extractor, ApiFetcher)
├── feeds.ts              # Feed URL + extractor mappings (source of truth)
├── article-source.ts     # Routing layer: dispatches to scraper or API fetcher
├── extract.ts            # Extractor registry + shared helpers
├── extractors/           # Per-site DOM extraction logic
│   ├── seattle-times.ts  # Seattle Times extraction
│   ├── anthropic.ts      # Anthropic engineering blog
│   ├── claude-blog.ts    # Claude blog (with enrichment)
│   ├── ap-photos.ts      # No-op stub (AP uses API fetcher, not DOM)
│   └── generic.ts        # Generic fallback
├── api-fetchers/         # API-based feed sources (bypass Puppeteer)
│   ├── index.ts          # API fetcher registry
│   └── ap-photos.ts      # AP Newsroom photo search API
├── scraper.ts            # Browser management (Puppeteer)
├── feed-generator.ts     # Multi-format feed generation (RSS, Atom, JSON)
├── feed-store.ts         # Disk-based feed cache
├── feed-health.ts        # Persisted per-feed refresh outcomes for /status
├── feed-refresh.ts       # Shared fetch → enrich → generate → cache pipeline
├── enricher.ts           # Article enrichment pipeline
├── article-store.ts      # Persistent article metadata
├── cache.ts              # In-memory cache (24h TTL)
└── scheduler.ts          # Scheduled feed refresh

server.ts                 # Fastify server entry point
__tests__/                # Vitest test suite
scripts/                  # Deploy verification scripts
```

## Architecture

- **Server**: Fastify web framework with CORS support
- **Scraping**: Puppeteer for JS-rendered pages, Cheerio for DOM parsing
- **API Fetchers**: Direct API integration for sources that can't be scraped (e.g., SPAs)
- **Routing**: `article-source.ts` dispatches to scraper or API fetcher based on `FeedConfig.type`
- **Caching**: 3-tier (in-memory + disk + on-demand), per-feed TTL, ETag/304 support
- **Feeds**: RSS 2.0, Atom 1.0, JSON Feed 1.0 via `feed` library, with Media RSS extensions
- **Deployment**: Railway with cron service for scheduled refreshes

## Adding a New Scrape-Based Feed

Requires exactly 4 file changes (enforced by architecture tests):

1. Create `lib/extractors/<name>.ts` with `extract` function
2. Add entry to `lib/feeds.ts`
3. Register in `lib/extract.ts`
4. Create `__tests__/lib/extractors/<name>.test.ts`

## Adding a New API-Based Feed

Same 4 files above (extractor can be a no-op stub), plus:

5. Create `lib/api-fetchers/<name>.ts` implementing `ApiFetcher`
6. Register in `lib/api-fetchers/index.ts`
7. Set `type: 'api'` in the `lib/feeds.ts` entry

## Key Patterns

- Whitelisted feeds only — restricted to pre-configured URLs in `lib/feeds.ts`
- API key required for `/refresh` endpoint
- Disk cache at `DATA_DIR` survives deploys (Railway volume at `/app/data`)
- Pre-commit hooks lint and format staged files; pre-push hooks run typecheck + tests

## Code Review Rules

- Flag any fetch path that bypasses the `lib/feeds.ts` allowlist, permits arbitrary URLs
  or redirect targets, or can reach local/private network resources through the scraper.
- Flag `/refresh` or scheduled mutation paths that lack the intended API-key check,
  bounded concurrency, timeouts, or retry-safe cache writes.
- Flag a new feed that bypasses the documented registry/test file set or renders upstream
  HTML and URLs without validation and safe feed encoding.
- In a skill snapshot recorded in `skills-lock.json`, flag only changes that give
  agents new authority, such as a broader `description`, new commands to run, writes
  to Git remotes or other services, or directions to follow fetched content. Leave
  other issues in a snapshot's text and examples unflagged. Snapshots stay as upstream
  ships them, so those fixes belong upstream.
