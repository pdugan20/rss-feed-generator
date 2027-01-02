import NodeCache from 'node-cache';
import { DEFAULT_CACHE_TTL_MS } from './feeds';

const cache = new NodeCache({
  stdTTL: DEFAULT_CACHE_TTL_MS / 1000,
  checkperiod: 3600, // Check for expired keys every hour
  useClones: false,
  maxKeys: 100,
});

cache.on('expired', (key: string, _value: unknown) => {
  console.log(`Cache expired for key: ${key}`);
});

export default cache;
