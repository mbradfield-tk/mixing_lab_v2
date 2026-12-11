import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vitest/config";
import react from "@vitejs/plugin-react";

/**
 * Clears old build files but keeps the ``dist`` folders. Vite's own cleaning deletes and
 * recreates the folders; under a syncing folder (OneDrive) the recreated ones can be renamed
 * to "dist 2" / "assets 2", which leaves the API serving a missing app.
 */
function keepOutDirFolders(): Plugin {
  const clear = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) clear(join(dir, entry.name));
      else rmSync(join(dir, entry.name));
    }
  };
  return {
    name: "keep-out-dir-folders",
    apply: "build",
    buildStart() {
      clear(join(import.meta.dirname, "dist"));
    },
  };
}

// Dev server proxies the API and media to uvicorn (`uvicorn api.main:app --port 8000`).
const API = process.env.MIXING_LAB_API ?? "http://127.0.0.1:8000";

export default defineConfig({
  base: "/app/",
  plugins: [react(), keepOutDirFolders()],
  build: { emptyOutDir: false },
  server: {
    port: 5173,
    proxy: {
      "/api": API,
      "/vimages": API,
      "/vassets": API,
    },
  },
  test: {
    environment: "jsdom",
  },
});
