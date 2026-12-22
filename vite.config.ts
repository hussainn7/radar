import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [svelte()],
  clearScreen: false,
  server: {
    port: 5273,
    strictPort: true,
    host: "127.0.0.1",
    watch: { ignored: ["**/target*/**", "**/crates/**", "**/src-tauri/**"] },
  },
  build: {
    // WebKit shipped with macOS 13, the oldest supported release.
    target: "safari16.4",
    chunkSizeWarningLimit: 1200,
  },
  resolve: process.env.VITEST ? { conditions: ["browser"] } : {},
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    // Whole journeys through the interface, also on a busy machine.
    testTimeout: 20_000,
  },
});
