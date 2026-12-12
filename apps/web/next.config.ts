import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@myshell/contracts", "@myshell/security"],
};

export default nextConfig;
