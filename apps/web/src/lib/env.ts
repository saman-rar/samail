/**
 * Browser-safe configuration. Only `NEXT_PUBLIC_*` variables are inlined into
 * the client bundle, so never read server secrets in this module.
 */
export const PUBLIC_API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
