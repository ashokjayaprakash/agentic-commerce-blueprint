const { loadStoryline } = require("@act/core")
const checkEnvVariables = require("./check-env-variables")

checkEnvVariables()

/**
 * Medusa Cloud-related environment variables
 */
const S3_HOSTNAME = process.env.MEDUSA_CLOUD_S3_HOSTNAME
const S3_PATHNAME = process.env.MEDUSA_CLOUD_S3_PATHNAME

// Backend that serves the OAuth server (Better Auth + Poppy facade) and the
// Poppy API. The storefront origin is the public one; these paths are proxied.
const BACKEND_URL =
  process.env.MEDUSA_BACKEND_URL ||
  process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL ||
  "http://localhost:9000"

/**
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  reactStrictMode: true,
  // Client code (search-client, assistant cards) reads the store currency and locale from here.
  env: {
    NEXT_PUBLIC_STORE_CURRENCY: loadStoryline().region.currencyCode.toLowerCase(),
    NEXT_PUBLIC_STORE_LOCALE: loadStoryline().region.locale,
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [{ key: "Link", value: '</.well-known/ucp>; rel="ucp"' }],
      },
      {
        source: "/:countryCode/products/:handle",
        headers: [{ key: "Vary", value: "Accept" }],
      },
    ]
  },
  async rewrites() {
    return {
      beforeFiles: [
        // Proxied as is (method, body, Location, Set-Cookie). Sources are
        // specific so /.well-known/ucp and the other storefront routes stay ours.
        { source: "/oauth/:path*", destination: `${BACKEND_URL}/oauth/:path*` },
        {
          source: "/.well-known/oauth-authorization-server/:path*",
          destination: `${BACKEND_URL}/.well-known/oauth-authorization-server/:path*`,
        },
        {
          source: "/.well-known/poppy.json",
          destination: `${BACKEND_URL}/.well-known/poppy.json`,
        },
        { source: "/poppy/:path*", destination: `${BACKEND_URL}/poppy/:path*` },
        {
          source: "/:countryCode/products/:handle([^/.]+).md",
          destination: "/:countryCode/products/:handle/markdown",
        },
        {
          source: "/:countryCode/products/:handle([^/.]+)",
          has: [{ type: "header", key: "accept", value: ".*text/markdown.*" }],
          destination: "/:countryCode/products/:handle/markdown",
        },
      ],
    }
  },
  logging: {
    fetches: {
      fullUrl: true,
    },
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
    qualities: [50, 75],
    remotePatterns: [
      {
        protocol: "http",
        hostname: "localhost",
      },
      {
        protocol: "https",
        hostname: "*.s3.*.amazonaws.com",
      },
      {
        protocol: "https",
        hostname: "*.s3.amazonaws.com",
      },
      ...(S3_HOSTNAME && S3_PATHNAME
        ? [
            {
              protocol: "https",
              hostname: S3_HOSTNAME,
              pathname: S3_PATHNAME,
            },
          ]
        : []),
    ],
  },
}

module.exports = nextConfig
