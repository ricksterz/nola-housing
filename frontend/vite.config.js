import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const here = path.dirname(fileURLToPath(import.meta.url));

// VITE_BASE="./" (relative) for GitHub Pages: one build works at nolaatlas.com/ and under any
// folder (the old github.io project path), which keeps a domain switch from breaking assets.
// The Atlas view imports the flood-tract GeoJSON from the ETL tree, one directory above this package.
export default defineConfig({
  base: process.env.VITE_BASE || "/",
  plugins: [react()],
  server: { fs: { allow: [path.resolve(here, "..")] } },
});
