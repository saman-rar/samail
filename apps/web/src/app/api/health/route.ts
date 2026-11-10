import { NextResponse } from 'next/server';

import { fetchHealth } from '@/lib/api';
import type { HealthResult } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Same-origin proxy for the live health widget. Keeping the probe server-side
 * avoids CORS, keeps the API base URL out of the browser bundle, and lets the
 * response be validated with the shared Zod contract.
 */
export async function GET(): Promise<NextResponse<HealthResult>> {
  const result = await fetchHealth();
  return NextResponse.json(result, {
    headers: { 'cache-control': 'no-store' },
  });
}
