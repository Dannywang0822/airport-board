import type { NextConfig } from "next";
import { normalizeBasePath } from "./lib/base-path";

const basePath = normalizeBasePath(process.env.BASE_PATH);

const nextConfig: NextConfig = {
  ...(basePath ? { basePath } : {}),
  env: {
    NEXT_PUBLIC_BASE_PATH: basePath,
  },
  output: "standalone",
  poweredByHeader: false,
  devIndicators: false,
};

export default nextConfig;
