import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    ssr: "checker/checker.ts",
    outDir: "electron/checker",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rollupOptions: { output: { entryFileNames: "checker.mjs", format: "es" } },
  },
  ssr: { noExternal: true, target: "node" },
});
