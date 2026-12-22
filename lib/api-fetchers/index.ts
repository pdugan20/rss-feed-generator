import type { ApiFetcher } from '../types';
import apPhotos from './ap-photos';
import hackernewsTop from './hackernews-top';

const apiFetchers: Record<string, ApiFetcher> = {
  'ap-photos': apPhotos,
  'hackernews-top': hackernewsTop,
};

function getApiFetcher(name: string): ApiFetcher | null {
  return apiFetchers[name] || null;
}

export { getApiFetcher, apiFetchers };
