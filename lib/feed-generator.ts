import type { Article, FeedFormat, GeneratedFeeds } from './types';
import { getFeedConfig, feedTtlMs } from './feeds';

class FeedGenerator {
  async generateFeeds(
    sourceUrl: string,
    articles: Article[],
    pageTitle: string
  ): Promise<GeneratedFeeds> {
    const { Feed } = await import('feed');

    const siteUrl = new URL(sourceUrl);
    const siteName = this.extractSiteName(siteUrl);
    const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
    const feedUrlBase = `${baseUrl}/feed?url=${encodeURIComponent(sourceUrl)}`;

    const config = getFeedConfig(sourceUrl);
    const maxItems = config?.maxItems;
    const feedArticles = maxItems ? articles.slice(0, maxItems) : articles;

    const feed = new Feed({
      title: pageTitle || siteName,
      description: `Auto-generated feed from ${siteUrl.hostname}`,
      id: sourceUrl,
      link: sourceUrl,
      language: 'en',
      ttl: Math.round(feedTtlMs(sourceUrl) / 60000),
      image: this.findFavicon(feedArticles),
      copyright: `${new Date().getFullYear()} ${siteName}`,
      updated: new Date(),
      generator: 'RSS Feed Generator Service',
      feedLinks: {
        rss: feedUrlBase,
        atom: `${feedUrlBase}&format=atom`,
        json: `${feedUrlBase}&format=json`,
      },
    });

    let hasReadingTime = false;
    let hasMediaContent = false;

    feedArticles.forEach((article) => {
      // Only set `published` when we have a real date from the DOM or
      // article store. Undated articles get `date` (maps to date_modified
      // in JSON Feed) but NOT `published` (maps to date_published),
      // so downstream consumers can distinguish genuine publish dates
      // from "we don't know when this was published".
      const item: Parameters<typeof feed.addItem>[0] = {
        title: article.title,
        id: article.guid || article.link,
        link: article.link,
        description: article.description || article.title,
        date: article.pubDate || new Date(),
        ...(article.pubDate ? { published: article.pubDate } : {}),
      };

      if (article.imageUrl) {
        item.image = article.imageUrl;
      }

      if (article.categories?.length) {
        item.category = article.categories.map((name) => ({ name }));
      }

      const extensions: Array<{ name: string; objects: Record<string, unknown> }> = [];

      if (article.readingTime) {
        hasReadingTime = true;
        extensions.push({
          name: 'cn:readingTime',
          objects: { _text: String(article.readingTime) },
        });
      }

      if (article.imageUrl && article.imageWidth && article.imageHeight) {
        hasMediaContent = true;
        extensions.push({
          name: 'media:content',
          objects: {
            _attributes: {
              url: article.imageUrl,
              type: article.imageMimeType || 'image/jpeg',
              width: String(article.imageWidth),
              height: String(article.imageHeight),
              medium: 'image',
            },
          },
        });
      }

      if (extensions.length > 0) {
        item.extensions = extensions;
      }

      feed.addItem(item);
    });

    let rss = feed.rss2();

    // Add namespace declarations
    const namespaces: string[] = [];
    if (hasReadingTime) {
      namespaces.push('xmlns:cn="https://claudenotes.co/rss-extensions"');
    }
    if (hasMediaContent) {
      namespaces.push('xmlns:media="http://search.yahoo.com/mrss/"');
    }
    if (namespaces.length > 0) {
      rss = rss.replace('version="2.0"', `version="2.0" ${namespaces.join(' ')}`);
    }

    let json = feed.json1();
    if (hasReadingTime) {
      const parsed = JSON.parse(json);
      for (const item of parsed.items) {
        if (item['cn:readingTime']) {
          if (!item._cn) item._cn = {};
          item._cn.readingTime = Number(item['cn:readingTime']._text);
          delete item['cn:readingTime'];
        }
      }
      json = JSON.stringify(parsed, null, 4);
    }

    // Feed 6 parses Atom IDs as URLs. Keep opaque AP and HN IDs in RSS and JSON.
    const atom = new Feed(feed.options);
    for (const item of feed.items) {
      atom.addItem(item.id && !URL.canParse(item.id) ? { ...item, id: item.link } : item);
    }

    return {
      rss,
      atom: atom.atom1(),
      json,
    };
  }

  extractSiteName(url: URL): string {
    const hostname = url.hostname;

    const parts = hostname.split('.');
    if (parts.length > 2) {
      parts.shift();
    }

    const name = parts[0];
    // Short names (2-3 chars) like "ap", "bbc" are likely acronyms — uppercase them
    if (name.length <= 3) {
      return name.toUpperCase();
    }
    return name.charAt(0).toUpperCase() + name.slice(1);
  }

  findFavicon(articles: Article[]): string | undefined {
    for (const article of articles) {
      if (article.imageUrl) {
        return article.imageUrl;
      }
    }
    return undefined;
  }

  extractCategories(url: string): string[] {
    const path = new URL(url).pathname;
    const segments = path.split('/').filter((s) => s.length > 0);

    return segments.map((segment) => {
      return segment
        .replace(/-/g, ' ')
        .split(' ')
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
    });
  }

  getContentType(format: FeedFormat): string {
    switch (format) {
      case 'atom':
        return 'application/atom+xml; charset=utf-8';
      case 'json':
        return 'application/feed+json; charset=utf-8';
      default:
        return 'application/rss+xml; charset=utf-8';
    }
  }
}

export default new FeedGenerator();
