import type {NextConfig} from 'next';
import { execSync } from 'child_process';

let gitCommit = 'd3c277e';
try {
  gitCommit = execSync('git rev-parse --short HEAD').toString().trim();
} catch {}

const nextConfig: NextConfig = {
  experimental: {
    agentUpgrade: 'security',
  },
  env: {
    NEXT_PUBLIC_APP_VERSION: 'v1.0.74',
    NEXT_PUBLIC_GIT_COMMIT: gitCommit,
  },
  generateBuildId: async () => {
    return `build-${Date.now()}`;
  },
  /* config options here */
  devIndicators: false,
  productionBrowserSourceMaps: false,
  outputFileTracingExcludes: {
    '*': [
      '**/*.js.map',
      '**/*.mjs.map',
      'data/**',
      'admin.html',
      'public/admin.html',
      'scratch/**',
      'publicidad/**',
    ],
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  compiler: {
    removeConsole: process.env.NODE_ENV === 'production' ? { exclude: ['error', 'warn'] } : false,
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'placehold.co',
        port: '',
        pathname: '/**',
      },
    ],
  },
  // @ts-ignore
  allowedDevOrigins: [
    '*.trycloudflare.com',
    'localhost:9005',
    '127.0.0.1:9005'
  ],
  async headers() {
    const isProd = process.env.NODE_ENV === 'production';

    const buildCsp = (allowAdminCdn: boolean) =>
      [
        "default-src 'self'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'self'",
        "object-src 'none'",
        `script-src 'self' 'unsafe-inline' https://www.youtube.com https://s.ytimg.com${allowAdminCdn ? ' https://cdn.tailwindcss.com' : ''}${isProd ? '' : " 'unsafe-eval'"}`,
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "img-src 'self' data: blob: https:",
        "media-src 'self' blob: data: https:",
        `connect-src 'self' data: blob: https: wss:${allowAdminCdn || !isProd ? ' http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*' : ''}`,
        "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com",
        "worker-src 'self' blob:",
      ].join('; ');

    const commonSecurityHeaders = [
      {
        key: 'X-Content-Type-Options',
        value: 'nosniff',
      },
      {
        key: 'X-Frame-Options',
        value: 'SAMEORIGIN',
      },
      {
        key: 'Referrer-Policy',
        value: 'strict-origin-when-cross-origin',
      },
      {
        key: 'Permissions-Policy',
        value: 'camera=(), microphone=(self), geolocation=()',
      },
      ...(isProd
        ? [
            {
              key: 'Strict-Transport-Security',
              value: 'max-age=31536000; includeSubDomains',
            },
          ]
        : []),
    ];

    const appSecurityHeaders = [
      ...commonSecurityHeaders,
      {
        key: 'Content-Security-Policy',
        value: buildCsp(false),
      },
    ];

    const adminSecurityHeaders = [
      ...commonSecurityHeaders.filter((h) => h.key !== 'X-Frame-Options'),
      {
        key: 'X-Frame-Options',
        value: 'DENY',
      },
      {
        key: 'X-Robots-Tag',
        value: 'noindex, nofollow',
      },
      {
        key: 'Cache-Control',
        value: 'no-store, no-cache, must-revalidate, private',
      },
      {
        key: 'Content-Security-Policy',
        value: buildCsp(true),
      },
    ];

    const noStoreHeaders = [
      {
        key: 'Cache-Control',
        value: 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
      },
      {
        key: 'Cloudflare-CDN-Cache-Control',
        value: 'no-store',
      },
      {
        key: 'CDN-Cache-Control',
        value: 'no-store',
      },
      {
        key: 'Surrogate-Control',
        value: 'no-store',
      },
      {
        key: 'Pragma',
        value: 'no-cache',
      },
      {
        key: 'Expires',
        value: '0',
      },
    ];

    return [
      {
        source: '/admin.html',
        headers: adminSecurityHeaders,
      },
      {
        source: '/',
        headers: appSecurityHeaders,
      },
      {
        source: '/:path((?!admin\\.html$).*)',
        headers: appSecurityHeaders,
      },
      {
        source: '/sounds/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=604800, stale-while-revalidate=86400',
          },
          {
            key: 'Cloudflare-CDN-Cache-Control',
            value: 'public, max-age=604800',
          },
        ],
      },
      {
        source: '/(avatars|images|icons)/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=604800, stale-while-revalidate=86400',
          },
          {
            key: 'Cloudflare-CDN-Cache-Control',
            value: 'public, max-age=604800',
          },
        ],
      },
      {
        source: '/api/:path*',
        headers: noStoreHeaders,
      },
      {
        source: '/sw.js',
        headers: noStoreHeaders,
      },
      {
        source: '/manifest.json',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-cache, must-revalidate, max-age=0',
          },
        ],
      },
      {
        source: '/(|login|certification)',
        headers: noStoreHeaders,
      },
    ];
  },
};

export default nextConfig;
