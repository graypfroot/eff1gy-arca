import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./",
  plugins: [react()],
  publicDir: "eff1gy/public",
  server: { port: 5190, strictPort: true, fs: { allow: ["."] } },
  build: { chunkSizeWarningLimit: 2000 },
  test: { environment: "node", include: ["tests/**/*.test.ts"] },
});
