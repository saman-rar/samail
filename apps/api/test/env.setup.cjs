/**
 * Integration-test environment.
 *
 * The suites must never touch the development database, but requiring every
 * caller to export `TEST_DATABASE_URL` made it easy to run them against the
 * wrong one. This derives it: an explicit `TEST_DATABASE_URL` wins, otherwise
 * the configured database name gets a `_test` suffix.
 */
const path = require('node:path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });

function testUrl(value) {
  const url = new URL(value);
  const database = url.pathname.replace(/^\//, '');

  if (database.endsWith('_test')) return value;

  url.pathname = `/${database}_test`;
  return url.toString();
}

const configured = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;

if (!configured) {
  throw new Error('Neither TEST_DATABASE_URL nor DATABASE_URL is set for the integration suite');
}

process.env.TEST_DATABASE_URL = configured.endsWith('_test') ? configured : testUrl(configured);
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
