import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
