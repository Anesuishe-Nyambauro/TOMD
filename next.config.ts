import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pdf-parse", "turndown"],
  webpack: (config) => {
    // Allow pdf.js worker to be loaded as a URL
    config.resolve.alias.canvas = false;
    return config;
  },
};

export default nextConfig;
