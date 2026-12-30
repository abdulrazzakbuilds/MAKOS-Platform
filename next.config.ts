import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  /* native/driver modules must not be bundled - loaded from node_modules at
     runtime (organization data providers: duckdb, better-sqlite3, pg, mysql2,
     mongodb, ioredis) */
  serverExternalPackages: [
    "duckdb",
    "better-sqlite3",
    "pg",
    "mysql2",
    "mongodb",
    "ioredis",
  ],
  /* the floating dev-tools badge is a dev-only artifact - it pollutes
     the product preview, so it stays off */
  devIndicators: false,
  typescript: {
    ignoreBuildErrors: true,
  },
  reactStrictMode: false,
};

export default nextConfig;
