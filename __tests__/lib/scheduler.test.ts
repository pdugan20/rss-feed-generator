import cache from '../../lib/cache';
import feedGenerator from '../../lib/feed-generator';
import feedStore from '../../lib/feed-store';
import { feedUrls } from '../../lib/feeds';
import * as articleSource from '../../lib/article-source';
import scheduler from '../../lib/scheduler';

vi.mock('../../lib/article-source');
vi.mock('../../lib/cache');
vi.mock('../../lib/feed-generator');
vi.mock('../../lib/feed-store');
vi.mock('../../lib/feed-health', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  feedHealth: {
    get: vi.fn().mockReturnValue(null),
    recordSuccess: vi.fn(),
    recordFailure: vi.fn(),
  },
}));
vi.mock('../../lib/enricher', () => ({
  enrichArticles: vi.fn().mockResolvedValue(undefined),
}));

const mockedArticleSource = vi.mocked(articleSource);
const mockedCache = vi.mocked(cache);
const mockedFeedGenerator = vi.mocked(feedGenerator);
const mockedFeedStore = vi.mocked(feedStore);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Scheduler', () => {
  describe('getFeeds', () => {
    test('returns feed URLs from config', () => {
      const feeds = scheduler.getFeeds();
      expect(feeds).toEqual(feedUrls);
    });
  });

  describe('addFeed', () => {
    test('adds a new feed URL', () => {
      scheduler.addFeed('https://example.com/feed');
      expect(scheduler.getFeeds()).toContain('https://example.com/feed');
    });

    test('does not duplicate existing URLs', () => {
      const initialLength = scheduler.getFeeds().length;
      scheduler.addFeed(feedUrls[0]);
      expect(scheduler.getFeeds()).toHaveLength(initialLength);
    });
  });

  describe('removeFeed', () => {
    test('removes a feed URL', () => {
      const urlToRemove = feedUrls[feedUrls.length - 1];
      scheduler.removeFeed(urlToRemove);
      expect(scheduler.getFeeds()).not.toContain(urlToRemove);
    });

    test('handles non-existent URL gracefully', () => {
      const initialLength = scheduler.getFeeds().length;
      scheduler.removeFeed('https://nonexistent.com/feed');
      expect(scheduler.getFeeds()).toHaveLength(initialLength);
    });
  });

  describe('refreshFeeds', () => {
    test('scrapes and caches each feed', async () => {
      const mockArticles = [
        {
          title: 'Test',
          link: 'https://example.com/1',
          description: 'desc',
          pubDate: new Date(),
          imageUrl: null,
          guid: 'https://example.com/1',
        },
      ];
      mockedArticleSource.fetchArticles.mockResolvedValue({
        articles: mockArticles,
        pageTitle: 'Test Page',
      });
      mockedFeedGenerator.generateFeeds.mockResolvedValue({
        rss: '<rss>mock</rss>',
        atom: '<feed>mock</feed>',
        json: '{}',
      });

      await scheduler.refreshFeeds();

      expect(mockedArticleSource.fetchArticles).toHaveBeenCalledTimes(feedUrls.length);
      expect(mockedCache.del).toHaveBeenCalledTimes(feedUrls.length);
      expect(mockedFeedGenerator.generateFeeds).toHaveBeenCalledTimes(feedUrls.length);
      expect(mockedCache.set).toHaveBeenCalledTimes(feedUrls.length);
      expect(mockedFeedStore.set).toHaveBeenCalledTimes(feedUrls.length);
    });

    test('handles scraper errors gracefully', async () => {
      mockedArticleSource.fetchArticles.mockRejectedValue(new Error('Network error'));

      await expect(scheduler.refreshFeeds()).resolves.toBeUndefined();
      expect(mockedCache.set).not.toHaveBeenCalled();
      expect(mockedFeedStore.set).not.toHaveBeenCalled();
    });

    test('skips caching when no articles found', async () => {
      mockedArticleSource.fetchArticles.mockResolvedValue({
        articles: [],
        pageTitle: 'Empty Page',
      });

      await scheduler.refreshFeeds();

      expect(mockedFeedGenerator.generateFeeds).not.toHaveBeenCalled();
      expect(mockedCache.set).not.toHaveBeenCalled();
      expect(mockedFeedStore.set).not.toHaveBeenCalled();
    });
  });
});
