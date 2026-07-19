import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@playwright/test", "playwright-core", "sharp"],
};

export default nextConfig;
