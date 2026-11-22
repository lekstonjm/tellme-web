import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** Écrit sw.js avec la liste des fichiers du build (pour jouer hors ligne). */
function serviceWorker(): Plugin {
  return {
    name: "tellme-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const files = ["./", ...Object.keys(bundle).filter((f) => !f.endsWith(".map")).map((f) => "./" + f),
        "./manifest.webmanifest", "./icons/icon.svg", "./icons/icon-192.png", "./icons/icon-512.png"];
      const version = Date.now().toString(36);
      const source = readFileSync(resolve(__dirname, "src/sw-template.js"), "utf8")
        .replace("__VERSION__", version)
        .replace("__FILES__", JSON.stringify([...new Set(files)], null, 1));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [serviceWorker()],
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      input: { main: resolve(__dirname, "index.html"), editor: resolve(__dirname, "editor.html") },
    },
  },
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 60_000,
  },
});
