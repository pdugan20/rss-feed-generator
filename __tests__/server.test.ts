import cache from '../lib/cache';
import feedGenerator from '../lib/feed-generator';
import feedStore from '../lib/feed-store';
import articleStore from '../lib/article-store';
import { buildApp, ALLOWED_FEEDS, releaseRefreshLock } from '../server';
import { feedUrls, feeds } from '../lib/feeds';
import type { FastifyInstance } from 'fastify';
import type { GeneratedFeeds } from '../lib/types';
import * as articleSource from '../lib/article-source';
import { feedHealth } from '../lib/feed-health';

vi.mock('../lib/article-source');
vi.mock('../lib/cache');
vi.mock('../lib/feed-generator');
vi.mock('../lib/feed-store');
vi.mock('../lib/feed-health', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  feedHealth: {
    get: vi.fn().mockReturnValue(null),
    recordSuccess: vi.fn(),
    recordFailure: vi.fn(),
  },
}));
vi.mock('../lib/enricher', () => ({
  enrichArticles: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../lib/article-store', () => ({
  default: {
    clearReadingTimes: vi.fn().mockReturnValue(0),
    save: vi.fn(),
  },
}));

const mockedArticleSource = vi.mocked(articleSource);
const mockedCache = vi.mocked(cache);
const mockedFeedGenerator = vi.mocked(feedGenerator);
const mockedFeedStore = vi.mocked(feedStore);
const mockedFeedHealth = vi.mocked(feedHealth);

const TEST_API_KEY = 'test-api-key-12345';
const MARINERS_URL = 'https://www.seattletimes.com/sports/mariners/';

const MOCK_FEEDS: GeneratedFeeds = {
  rss: '<rss>test rss</rss>',
  atom: '<feed>test atom</feed>',
  json: '{"version":"https://jsonfeed.org/version/1","items":[]}',
};

let app: FastifyInstance;

beforeAll(() => {
  process.env.API_KEY = TEST_API_KEY;
});

beforeEach(async () => {
  vi.clearAllMocks();
  releaseRefreshLock();
  const getTtl: (key: string) => number | undefined = cache.getTtl;
  vi.mocked(getTtl).mockReturnValue(Date.now() + 60000);
  mockedCache.get.mockReturnValue(undefined);
  mockedFeedHealth.get.mockReturnValue(null);
  mockedFeedGenerator.getContentType.mockImplementation((format) => {
    if (format === 'atom') return 'application/atom+xml; charset=utf-8';
    if (format === 'json') return 'application/feed+json; charset=utf-8';
    return 'application/rss+xml; charset=utf-8';
  });
  app = buildApp({ logger: false });
  await app.ready();
});

afterEach(async () => {
  await app.close();
});

describe('ALLOWED_FEEDS', () => {
  test('matches feed config', () => {
    expect(ALLOWED_FEEDS).toEqual(feedUrls);
  });
});

describe('GET /', () => {
  test('returns service info', async () => {
    const response = await app.inject({ method: 'GET', url: '/' });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.service).toBe('RSS Feed Generator');
    expect(body.allowed_feeds).toBeDefined();
    expect(body.endpoints).toBeDefined();
    expect(body.endpoints['/status']).toBeDefined();
  });

  test('lists available formats', async () => {
    const response = await app.inject({ method: 'GET', url: '/' });
    const body = JSON.parse(response.body);
    expect(body.formats).toBeDefined();
    expect(body.formats.rss).toContain('default');
    expect(body.formats.atom).toBeDefined();
    expect(body.formats.json).toBeDefined();
  });

  test('auto-generates examples from feeds config', async () => {
    const response = await app.inject({ method: 'GET', url: '/' });
    const body = JSON.parse(response.body);
    const labels = feeds.map((f) => f.label);
    expect(Object.keys(body.examples)).toEqual(labels);
    for (const feed of feeds) {
      expect(body.examples[feed.label]).toContain(encodeURIComponent(feed.url));
    }
  });
});

describe('GET /health', () => {
  test('returns status ok', async () => {
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.status).toBe('ok');
    expect(body.timestamp).toBeDefined();
  });
});

describe('GET /feed', () => {
  test('returns 400 without url parameter', async () => {
    const response = await app.inject({ method: 'GET', url: '/feed' });
    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body);
    expect(body.error).toContain('required');
  });

  test('returns 403 for non-whitelisted URL', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/feed?url=https://evil.com/',
    });
    expect(response.statusCode).toBe(403);
    const body = JSON.parse(response.body);
    expect(body.error).toContain('not allowed');
  });

  test('returns cached RSS feed with X-Cache HIT', async () => {
    mockedCache.get.mockReturnValue(MOCK_FEEDS);

    const response = await app.inject({
      method: 'GET',
      url: `/feed?url=${encodeURIComponent(MARINERS_URL)}`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['x-cache']).toBe('HIT');
    expect(response.headers['content-type']).toContain('application/rss+xml');
    expect(response.body).toBe(MOCK_FEEDS.rss);
    expect(mockedArticleSource.fetchArticles).not.toHaveBeenCalled();
  });

  test('returns cached Atom feed when format=atom', async () => {
    mockedCache.get.mockReturnValue(MOCK_FEEDS);

    const response = await app.inject({
      method: 'GET',
      url: `/feed?url=${encodeURIComponent(MARINERS_URL)}&format=atom`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/atom+xml');
    expect(response.body).toBe(MOCK_FEEDS.atom);
  });

  test('returns cached JSON feed when format=json', async () => {
    mockedCache.get.mockReturnValue(MOCK_FEEDS);

    const response = await app.inject({
      method: 'GET',
      url: `/feed?url=${encodeURIComponent(MARINERS_URL)}&format=json`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/feed+json');
    expect(response.body).toBe(MOCK_FEEDS.json);
  });

  test('defaults to RSS for unknown format parameter', async () => {
    mockedCache.get.mockReturnValue(MOCK_FEEDS);

    const response = await app.inject({
      method: 'GET',
      url: `/feed?url=${encodeURIComponent(MARINERS_URL)}&format=invalid`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/rss+xml');
    expect(response.body).toBe(MOCK_FEEDS.rss);
  });

  test('scrapes and returns feed with X-Cache MISS on cache miss', async () => {
    mockedCache.get.mockReturnValue(undefined);
    mockedArticleSource.fetchArticles.mockResolvedValue({
      articles: [
        {
          title: 'Test Article',
          link: 'https://example.com/1',
          description: 'desc',
          pubDate: new Date(),
          imageUrl: null,
          guid: 'https://example.com/1',
        },
      ],
      pageTitle: 'Test Page',
    });
    mockedFeedGenerator.generateFeeds.mockResolvedValue(MOCK_FEEDS);

    const response = await app.inject({
      method: 'GET',
      url: `/feed?url=${encodeURIComponent(MARINERS_URL)}`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['x-cache']).toBe('MISS');
    expect(response.body).toBe(MOCK_FEEDS.rss);
    expect(mockedArticleSource.fetchArticles).toHaveBeenCalledWith(MARINERS_URL);
    expect(mockedCache.set).toHaveBeenCalled();
    expect(mockedFeedStore.set).toHaveBeenCalled();
  });

  test('returns disk-cached feed with X-Cache DISK on memory miss', async () => {
    mockedCache.get.mockReturnValue(undefined);
    mockedFeedStore.get.mockReturnValue({
      feeds: MOCK_FEEDS,
      sourceUrl: MARINERS_URL,
      articleCount: 5,
      cachedAt: new Date().toISOString(),
    });
    mockedFeedStore.isStale.mockReturnValue(false);

    const response = await app.inject({
      method: 'GET',
      url: `/feed?url=${encodeURIComponent(MARINERS_URL)}`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['x-cache']).toBe('DISK');
    expect(response.body).toBe(MOCK_FEEDS.rss);
    expect(mockedArticleSource.fetchArticles).not.toHaveBeenCalled();
    expect(mockedCache.set).toHaveBeenCalled();
  });

  test('scrapes when disk cache is stale', async () => {
    mockedCache.get.mockReturnValue(undefined);
    mockedFeedStore.get.mockReturnValue({
      feeds: MOCK_FEEDS,
      sourceUrl: MARINERS_URL,
      articleCount: 5,
      cachedAt: new Date(Date.now() - 100000000).toISOString(),
    });
    mockedFeedStore.isStale.mockReturnValue(true);

    mockedArticleSource.fetchArticles.mockResolvedValue({
      articles: [
        {
          title: 'Test',
          link: 'https://example.com/1',
          description: 'desc',
          pubDate: new Date(),
          imageUrl: null,
          guid: 'https://example.com/1',
        },
      ],
      pageTitle: 'Test',
    });
    mockedFeedGenerator.generateFeeds.mockResolvedValue(MOCK_FEEDS);

    const response = await app.inject({
      method: 'GET',
      url: `/feed?url=${encodeURIComponent(MARINERS_URL)}`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['x-cache']).toBe('MISS');
    expect(mockedArticleSource.fetchArticles).toHaveBeenCalled();
  });

  test('returns 404 when scraper finds no articles', async () => {
    mockedCache.get.mockReturnValue(undefined);
    mockedFeedStore.get.mockReturnValue(null);
    mockedArticleSource.fetchArticles.mockResolvedValue({ articles: [], pageTitle: 'Empty' });

    const response = await app.inject({
      method: 'GET',
      url: `/feed?url=${encodeURIComponent(MARINERS_URL)}`,
    });

    expect(response.statusCode).toBe(404);
    expect(mockedFeedHealth.recordFailure).toHaveBeenCalledWith(MARINERS_URL, 'No articles found');
  });

  test('serves the last good copy with X-Cache STALE when a refresh fails', async () => {
    mockedCache.get.mockReturnValue(undefined);
    mockedFeedStore.get.mockReturnValue({
      feeds: MOCK_FEEDS,
      sourceUrl: MARINERS_URL,
      articleCount: 5,
      cachedAt: new Date(Date.now() - 100000000).toISOString(),
    });
    mockedFeedStore.isStale.mockReturnValue(true);
    mockedArticleSource.fetchArticles.mockRejectedValue(new Error('Page request limit exceeded'));

    const response = await app.inject({
      method: 'GET',
      url: `/feed?url=${encodeURIComponent(MARINERS_URL)}`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers['x-cache']).toBe('STALE');
    expect(response.body).toBe(MOCK_FEEDS.rss);
    expect(mockedFeedHealth.recordFailure).toHaveBeenCalledWith(
      MARINERS_URL,
      'Page request limit exceeded'
    );
  });

  test('does not retry a refresh that failed within the backoff window', async () => {
    mockedCache.get.mockReturnValue(undefined);
    mockedFeedStore.get.mockReturnValue({
      feeds: MOCK_FEEDS,
      sourceUrl: MARINERS_URL,
      articleCount: 5,
      cachedAt: new Date(Date.now() - 100000000).toISOString(),
    });
    mockedFeedStore.isStale.mockReturnValue(true);
    mockedFeedHealth.get.mockReturnValue({
      lastAttemptAt: new Date().toISOString(),
      lastSuccessAt: null,
      lastError: 'Page request limit exceeded',
    });

    const response = await app.inject({
      method: 'GET',
      url: `/feed?url=${encodeURIComponent(MARINERS_URL)}`,
    });

    expect(response.headers['x-cache']).toBe('STALE');
    expect(mockedArticleSource.fetchArticles).not.toHaveBeenCalled();
  });
});

describe('POST /refresh', () => {
  test.each([undefined, ''])('rejects every refresh when API_KEY is %p', async (configuredKey) => {
    const previousKey = process.env.API_KEY;
    if (configuredKey === undefined) delete process.env.API_KEY;
    else process.env.API_KEY = configuredKey;

    try {
      for (const suppliedKey of [undefined, '', 'your-secret-api-key', TEST_API_KEY]) {
        const response = await app.inject({
          method: 'POST',
          url: '/refresh',
          headers: suppliedKey === undefined ? {} : { api_key: suppliedKey },
          payload: { force: true },
        });
        expect(response.statusCode).toBe(401);
      }

      expect(mockedArticleSource.fetchArticles).not.toHaveBeenCalled();
      expect(mockedCache.del).not.toHaveBeenCalled();
      expect(mockedFeedStore.set).not.toHaveBeenCalled();
      expect(articleStore.clearReadingTimes).not.toHaveBeenCalled();
      expect(articleStore.save).not.toHaveBeenCalled();
      expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    } finally {
      if (previousKey === undefined) delete process.env.API_KEY;
      else process.env.API_KEY = previousKey;
    }
  });

  test('rejects the old key and accepts the replacement after rotation', async () => {
    const previousKey = process.env.API_KEY;
    const replacementKey = 'replacement-test-api-key';
    process.env.API_KEY = replacementKey;
    mockedArticleSource.fetchArticles.mockResolvedValue({ articles: [], pageTitle: 'Test' });

    try {
      const rejected = await app.inject({
        method: 'POST',
        url: '/refresh',
        headers: { api_key: TEST_API_KEY },
        payload: {},
      });
      expect(rejected.statusCode).toBe(401);
      expect(mockedArticleSource.fetchArticles).not.toHaveBeenCalled();

      const accepted = await app.inject({
        method: 'POST',
        url: '/refresh',
        headers: { api_key: replacementKey },
        payload: {},
      });
      expect(accepted.statusCode).toBe(200);
      expect(mockedArticleSource.fetchArticles).toHaveBeenCalledTimes(feedUrls.length);
    } finally {
      if (previousKey === undefined) delete process.env.API_KEY;
      else process.env.API_KEY = previousKey;
    }
  });

  test('returns 401 without API key', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/refresh',
      headers: { 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(response.statusCode).toBe(401);
  });

  test('returns 401 with wrong API key', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/refresh',
      headers: {
        'content-type': 'application/json',
        api_key: 'wrong-key',
      },
      payload: '{}',
    });
    expect(response.statusCode).toBe(401);
  });

  test('refreshes all feeds with valid API key', async () => {
    mockedArticleSource.fetchArticles.mockResolvedValue({
      articles: [
        {
          title: 'Test',
          link: 'https://example.com/1',
          description: 'desc',
          pubDate: new Date(),
          imageUrl: null,
          guid: 'https://example.com/1',
        },
      ],
      pageTitle: 'Test',
    });
    mockedFeedGenerator.generateFeeds.mockResolvedValue(MOCK_FEEDS);

    const response = await app.inject({
      method: 'POST',
      url: '/refresh',
      headers: {
        'content-type': 'application/json',
        api_key: TEST_API_KEY,
      },
      payload: '{}',
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.status).toBe('success');
    expect(body.results).toHaveLength(feedUrls.length);
    expect(mockedArticleSource.fetchArticles).toHaveBeenCalledTimes(feedUrls.length);
  });

  test('refreshes specific feed with valid API key and URL', async () => {
    mockedArticleSource.fetchArticles.mockResolvedValue({
      articles: [
        {
          title: 'Test',
          link: 'https://example.com/1',
          description: 'desc',
          pubDate: new Date(),
          imageUrl: null,
          guid: 'https://example.com/1',
        },
      ],
      pageTitle: 'Test',
    });
    mockedFeedGenerator.generateFeeds.mockResolvedValue(MOCK_FEEDS);

    const response = await app.inject({
      method: 'POST',
      url: '/refresh',
      headers: {
        'content-type': 'application/json',
        api_key: TEST_API_KEY,
      },
      payload: JSON.stringify({ url: MARINERS_URL }),
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.status).toBe('success');
    expect(body.articles_count).toBe(1);
    expect(mockedArticleSource.fetchArticles).toHaveBeenCalledWith(MARINERS_URL);
  });

  test('returns 403 for non-whitelisted URL in refresh', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/refresh',
      headers: {
        'content-type': 'application/json',
        api_key: TEST_API_KEY,
      },
      payload: JSON.stringify({ url: 'https://evil.com/' }),
    });

    expect(response.statusCode).toBe(403);
  });
});

describe('GET /status', () => {
  test('reports each feed as failing once its last success is over 36 hours old', async () => {
    mockedFeedStore.getMetadata.mockImplementation((url) =>
      url === MARINERS_URL
        ? { cachedAt: new Date(Date.now() - 40 * 3600 * 1000).toISOString(), articleCount: 20 }
        : { cachedAt: new Date().toISOString(), articleCount: 20 }
    );
    mockedFeedStore.isStale.mockReturnValue(false);
    mockedFeedHealth.get.mockImplementation((url) =>
      url === MARINERS_URL
        ? {
            lastAttemptAt: new Date().toISOString(),
            lastSuccessAt: null,
            lastError: 'Page request limit exceeded',
          }
        : null
    );

    const body = JSON.parse((await app.inject({ method: 'GET', url: '/status' })).body);

    expect(body.failing).toEqual(['mariners']);
    const mariners = body.feeds.find((f: { label: string }) => f.label === 'mariners');
    expect(mariners).toMatchObject({
      healthy: false,
      lastError: 'Page request limit exceeded',
    });
    expect(body.feeds.filter((f: { healthy: boolean }) => f.healthy)).toHaveLength(
      feeds.length - 1
    );
    mockedFeedStore.getMetadata.mockReset();
    mockedFeedHealth.get.mockReset();
  });

  test('returns degraded when no feeds are cached', async () => {
    mockedCache.get.mockReturnValue(undefined);
    mockedFeedStore.getMetadata.mockReturnValue(null);
    mockedFeedStore.isStale.mockReturnValue(true);
    const response = await app.inject({ method: 'GET', url: '/status' });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.status).toBe('degraded');
    expect(body.timestamp).toBeDefined();
    expect(body.feeds).toHaveLength(feeds.length);
    for (const feed of body.feeds) {
      expect(feed.cached).toBe(false);
      expect(feed.label).toBeDefined();
      expect(feed.url).toBeDefined();
      expect(feed.extractor).toBeDefined();
      expect(feed.memory).toBe(false);
      expect(feed.disk).toBe(false);
    }
  });

  test('returns healthy when all feeds are cached in memory', async () => {
    mockedCache.get.mockReturnValue(MOCK_FEEDS);
    mockedFeedStore.getMetadata.mockReturnValue(null);
    mockedFeedStore.isStale.mockReturnValue(true);
    const response = await app.inject({ method: 'GET', url: '/status' });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.status).toBe('healthy');
    for (const feed of body.feeds) {
      expect(feed.cached).toBe(true);
      expect(feed.memory).toBe(true);
    }
  });

  test('returns healthy when all feeds are cached on disk', async () => {
    mockedCache.get.mockReturnValue(undefined);
    mockedFeedStore.getMetadata.mockReturnValue({
      cachedAt: new Date().toISOString(),
      articleCount: 5,
    });
    mockedFeedStore.isStale.mockReturnValue(false);
    const response = await app.inject({ method: 'GET', url: '/status' });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.status).toBe('healthy');
    for (const feed of body.feeds) {
      expect(feed.cached).toBe(true);
      expect(feed.memory).toBe(false);
      expect(feed.disk).toBe(true);
      expect(feed.diskStale).toBe(false);
      expect(feed.diskArticleCount).toBe(5);
    }
  });

  test('returns degraded when some feeds are cached', async () => {
    mockedCache.get.mockImplementation((key: string | number) => {
      if (key === `feed:${feeds[0].url}`) return MOCK_FEEDS;
      return undefined;
    });
    mockedFeedStore.getMetadata.mockReturnValue(null);
    mockedFeedStore.isStale.mockReturnValue(true);
    const response = await app.inject({ method: 'GET', url: '/status' });
    const body = JSON.parse(response.body);
    expect(body.status).toBe('degraded');
    expect(body.feeds[0].cached).toBe(true);
    expect(body.feeds[1].cached).toBe(false);
  });
});

describe('GET /debug-dates', () => {
  test('returns 404 (endpoint removed)', async () => {
    const response = await app.inject({ method: 'GET', url: '/debug-dates' });
    expect(response.statusCode).toBe(404);
  });
});

describe('POST /refresh concurrency lock', () => {
  test('returns 409 when a refresh is already in progress', async () => {
    // Make scrapeArticles hang so the first request holds the lock
    let resolveFirst: () => void;
    const firstHangs = new Promise<void>((resolve) => {
      resolveFirst = resolve;
    });
    mockedArticleSource.fetchArticles.mockImplementationOnce(async () => {
      await firstHangs;
      return {
        articles: [
          {
            title: 'Test',
            link: 'https://example.com/1',
            description: 'desc',
            pubDate: new Date(),
            imageUrl: null,
            guid: 'https://example.com/1',
          },
        ],
        pageTitle: 'Test',
      };
    });
    mockedFeedGenerator.generateFeeds.mockResolvedValue(MOCK_FEEDS);

    // Start first refresh (will hang on scrapeArticles)
    const first = app.inject({
      method: 'POST',
      url: '/refresh',
      headers: { 'content-type': 'application/json', api_key: TEST_API_KEY },
      payload: JSON.stringify({ url: MARINERS_URL }),
    });

    // Give the first request time to acquire the lock
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Second request should be rejected
    const second = await app.inject({
      method: 'POST',
      url: '/refresh',
      headers: { 'content-type': 'application/json', api_key: TEST_API_KEY },
      payload: JSON.stringify({ url: MARINERS_URL }),
    });

    expect(second.statusCode).toBe(409);
    const body = JSON.parse(second.body);
    expect(body.error).toContain('already in progress');
    expect(body.started_seconds_ago).toBeDefined();

    // Unblock first request so it completes
    resolveFirst!();
    const firstResponse = await first;
    expect(firstResponse.statusCode).toBe(200);
  });

  test('releases lock after successful refresh', async () => {
    mockedArticleSource.fetchArticles.mockResolvedValue({
      articles: [
        {
          title: 'Test',
          link: 'https://example.com/1',
          description: 'desc',
          pubDate: new Date(),
          imageUrl: null,
          guid: 'https://example.com/1',
        },
      ],
      pageTitle: 'Test',
    });
    mockedFeedGenerator.generateFeeds.mockResolvedValue(MOCK_FEEDS);

    // First refresh completes
    const first = await app.inject({
      method: 'POST',
      url: '/refresh',
      headers: { 'content-type': 'application/json', api_key: TEST_API_KEY },
      payload: JSON.stringify({ url: MARINERS_URL }),
    });
    expect(first.statusCode).toBe(200);

    // Second refresh should succeed (lock released)
    const second = await app.inject({
      method: 'POST',
      url: '/refresh',
      headers: { 'content-type': 'application/json', api_key: TEST_API_KEY },
      payload: JSON.stringify({ url: MARINERS_URL }),
    });
    expect(second.statusCode).toBe(200);
  });

  test('releases lock after failed refresh', async () => {
    mockedArticleSource.fetchArticles.mockRejectedValueOnce(new Error('Scrape failed'));

    const first = await app.inject({
      method: 'POST',
      url: '/refresh',
      headers: { 'content-type': 'application/json', api_key: TEST_API_KEY },
      payload: JSON.stringify({ url: MARINERS_URL }),
    });
    expect(first.statusCode).toBe(500);

    // Lock should be released, next request succeeds
    mockedArticleSource.fetchArticles.mockResolvedValue({
      articles: [
        {
          title: 'Test',
          link: 'https://example.com/1',
          description: 'desc',
          pubDate: new Date(),
          imageUrl: null,
          guid: 'https://example.com/1',
        },
      ],
      pageTitle: 'Test',
    });
    mockedFeedGenerator.generateFeeds.mockResolvedValue(MOCK_FEEDS);

    const second = await app.inject({
      method: 'POST',
      url: '/refresh',
      headers: { 'content-type': 'application/json', api_key: TEST_API_KEY },
      payload: JSON.stringify({ url: MARINERS_URL }),
    });
    expect(second.statusCode).toBe(200);
  });

  test('does not require lock for auth-rejected requests', async () => {
    // Manually hold the lock
    // (simulate by sending a hanging request first)
    let resolveFirst: () => void;
    const firstHangs = new Promise<void>((resolve) => {
      resolveFirst = resolve;
    });
    mockedArticleSource.fetchArticles.mockImplementationOnce(async () => {
      await firstHangs;
      return { articles: [], pageTitle: 'Test' };
    });

    const first = app.inject({
      method: 'POST',
      url: '/refresh',
      headers: { 'content-type': 'application/json', api_key: TEST_API_KEY },
      payload: '{}',
    });

    await new Promise((resolve) => setTimeout(resolve, 50));

    // Auth-rejected request should return 401, not 409
    const authFail = await app.inject({
      method: 'POST',
      url: '/refresh',
      headers: { 'content-type': 'application/json', api_key: 'wrong-key' },
      payload: '{}',
    });
    expect(authFail.statusCode).toBe(401);

    resolveFirst!();
    await first;
  });
});
