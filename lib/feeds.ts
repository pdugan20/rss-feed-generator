import { FeedConfig } from './types';

export const DEFAULT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export function feedTtlMs(url: string): number {
  return getFeedConfig(url)?.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
}

const feeds: FeedConfig[] = [
  {
    url: 'https://www.seattletimes.com/sports/washington-huskies-football/',
    extractor: 'seattle-times',
    label: 'huskies',
    // The list is server-rendered; in Chromium the ad stack exceeds page limits.
    render: 'html',
  },
  {
    url: 'https://www.seattletimes.com/sports/mariners/',
    extractor: 'seattle-times',
    label: 'mariners',
    render: 'html',
  },
  {
    url: 'https://www.anthropic.com/engineering',
    extractor: 'anthropic',
    label: 'anthropic-engineering',
  },
  {
    url: 'https://claude.com/blog',
    extractor: 'claude-blog',
    label: 'claude-blog',
  },
  {
    url: 'https://newsroom.ap.org/editorial-photos-videos/search?query=Lindsey+Wasson&mediaType=photo&st=keyword',
    extractor: 'ap-photos',
    label: 'ap-mariners-photos',
    type: 'api',
    cacheTtlMs: 2 * 60 * 60 * 1000, // 2 hours
    maxItems: 30,
  },
  {
    url: 'https://red.anthropic.com',
    extractor: 'red-team',
    label: 'anthropic-red-team',
    // This source redirects to its canonical research page on the main site.
    pageOrigins: ['https://www.anthropic.com'],
  },
  {
    url: 'https://www.anthropic.com/news',
    extractor: 'anthropic-news',
    label: 'anthropic-news',
  },
  {
    url: 'https://news.ycombinator.com/front',
    extractor: 'hackernews-top',
    label: 'hackernews-top',
    type: 'api',
    cacheTtlMs: 6 * 60 * 60 * 1000, // 6 hours
    maxItems: 20, // top 10 stories x 2 items (article + HN discussion)
  },
];

const feedUrls: string[] = feeds.map((f) => f.url);

function getExtractorName(url: string): string | null {
  const entry = feeds.find((f) => f.url === url);
  return entry ? entry.extractor : null;
}

function getLabel(url: string): string | null {
  const entry = feeds.find((f) => f.url === url);
  return entry ? entry.label : null;
}

function getFeedConfig(url: string): FeedConfig | null {
  const entry = feeds.find((f) => f.url === url);
  return entry || null;
}

export { feeds, feedUrls, getExtractorName, getLabel, getFeedConfig };
