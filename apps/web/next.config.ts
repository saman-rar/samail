import type { NextConfig } from 'next';
import path from 'node:path';

/**
 * `output: 'standalone'` emits a self-contained server bundle for the Docker
 * image, but its file-tracing step creates symlinks, which fails on Windows
 * unless Developer Mode is enabled. Production builds set NEXT_OUTPUT=standalone
 * (see the phase-6 Dockerfile); local builds skip it.
 */
const standalone = process.env.NEXT_OUTPUT === 'standalone';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  ...(standalone
    ? {
        output: 'standalone' as const,
        outputFileTracingRoot: path.join(process.cwd(), '../..'),
      }
    : {}),
  // Linting runs as its own turbo task so `next build` stays focused on the build.
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: false },
};

export default nextConfig;
