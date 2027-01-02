import { rmSync } from 'node:fs';
import cache from '../lib/cache';
import { feeds } from '../lib/feeds';
import { buildApp } from '../server';

const dataDir = vi.hoisted(() => {
  const { mkdtempSync } = process.getBuiltinModule('node:fs');
  const { tmpdir } = process.getBuiltinModule('node:os');
  const directory = mkdtempSync(`${tmpdir()}/rss-expiration-`);
  vi.stubEnv('DATA_DIR', directory);
  return directory;
});

vi.mock('../lib/article-source', () => ({
  fetchArticles: async () => ({
    articles: [{ title: 'Example', link: 'https://example.com/story' }],
    pageTitle: 'Example',
  }),
}));
vi.mock('../lib/enricher', () => ({ enrichArticles: async () => {} }));

const hour = 3600000;
const app = buildApp({ logger: false });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-01T00:00:00Z'));
  vi.stubEnv('API_KEY', 'test-refresh');
});

afterEach(() => {
  vi.useRealTimers();
  cache.flushAll();
  rmSync(dataDir, { recursive: true, force: true });
});

afterAll(async () => {
  await app.close();
  vi.unstubAllEnvs();
});

test.each([
  ['ap-mariners-photos', 2],
  ['hackernews-top', 6],
  ['mariners', 24],
] as const)('%s expires at its original deadline after a disk read', async (label, hours) => {
  const { url } = feeds.find((feed) => feed.label === label)!;
  const route = '/feed?url=' + encodeURIComponent(url);
  const deadline = Date.now() + hours * hour;
  expect((await app.inject(route)).headers['x-cache']).toBe('MISS');
  expect(cache.getTtl('feed:' + url)).toBe(deadline);

  cache.flushAll();
  vi.setSystemTime(deadline - 1500);
  const restored = await app.inject(route);
  expect(restored.headers['x-cache']).toBe('DISK');
  expect(restored.headers['cache-control']).toBe('public, max-age=1');
  expect(cache.getTtl('feed:' + url)).toBe(deadline);
  vi.setSystemTime(deadline - 1);
  const hit = await app.inject(route);
  expect(hit.headers['x-cache']).toBe('HIT');
  expect(hit.headers['cache-control']).toBe('public, max-age=0');

  vi.setSystemTime(deadline);
  const status = (await app.inject('/status')).json();
  expect(status.feeds).toContainEqual(
    expect.objectContaining({ label, diskStale: true, cached: false })
  );
  expect((await app.inject(route)).headers['x-cache']).toBe('MISS');
});

test('refresh reports individual expirations and the first feed due for renewal', async () => {
  const refresh = async (payload: { url?: string }) =>
    (
      await app.inject({
        method: 'POST',
        url: '/refresh',
        headers: { api_key: 'test-refresh' },
        payload,
      })
    ).json();
  const url = feeds.find((feed) => feed.label === 'hackernews-top')!.url;
  expect((await refresh({ url })).cached_until).toBe('2027-01-01T06:00:00.000Z');
  const batch = await refresh({});
  expect(batch.cached_until).toBe('2027-01-01T02:00:00.000Z');
  expect(batch.results).toContainEqual(
    expect.objectContaining({ url, cached_until: '2027-01-01T06:00:00.000Z' })
  );
});
