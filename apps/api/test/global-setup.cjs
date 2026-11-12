/**
 * Clears the test BullMQ keyspace before the integration run.
 *
 * The suites share Redis with the development stack, and jobs enqueued by an
 * earlier run point at messages that no longer exist. A stale job makes the
 * worker log a Prisma error and abort the run, so start from a clean slate.
 *
 * Only `bull-test:*` keys are touched; the development queue is left alone.
 */
const path = require('node:path');
const dotenv = require('dotenv');
const { Redis } = require('ioredis');

module.exports = async () => {
  dotenv.config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });

  const url = process.env.TEST_REDIS_URL || process.env.REDIS_URL;
  if (!url) return;

  const redis = new Redis(url, { maxRetriesPerRequest: 2, lazyConnect: true });
  await redis.connect().catch(() => undefined);
  if (redis.status !== 'ready') {
    await redis.disconnect();
    return;
  }

  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', 'bull-test:*', 'COUNT', 500);
    cursor = next;
    if (keys.length > 0) await redis.del(...keys);
  } while (cursor !== '0');

  await redis.quit().catch(() => redis.disconnect());
};
