// Next.js config. The app's environment lives in the repo-root `.env` (one file shared by the app,
// the contracts and the scripts). Next only reads env files from its own directory, so the root file
// is loaded here before anything is bundled. A `frontend/.env.local`, when present, still wins.
import path from "node:path";
import { loadEnvConfig } from "@next/env";
import type { NextConfig } from "next";

loadEnvConfig(path.resolve(process.cwd(), ".."));

const nextConfig: NextConfig = {};

export default nextConfig;
