import { defineConfig } from "vite";

// Atlas Watch's service worker (src/sw.js) as one classic script at the site root (/sw.js), so it
// can control every page and runs in browsers without module service workers. Runs after the app
// build (npm run build) into the same dist folder.
export default defineConfig({
  publicDir: false,
  build: {
    outDir: "dist",
    emptyOutDir: false,
    copyPublicDir: false,
    lib: { entry: "src/sw.js", formats: ["iife"], name: "atlasWatchSw", fileName: () => "sw.js" },
  },
});
