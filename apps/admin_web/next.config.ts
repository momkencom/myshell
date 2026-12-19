import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  basePath: "/admin",
  devIndicators: false,
  transpilePackages: ["@myshell/contracts", "@myshell/security"],
  allowedDevOrigins: [
    "**.run.app",
    "**.google.com",
    "**.googleusercontent.com",
    "127.0.0.1",
    "localhost",
  ],
};

export default nextConfig;
