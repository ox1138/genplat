import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  root: ".",
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/ws": {
        target: "http://localhost:8787",
        ws: true,
        changeOrigin: true,
      },
      "/api": {
        target: "http://localhost:8787",
        changeOrigin: true,
      },
      "/r2": {
        target: "http://localhost:8787",
        changeOrigin: true,
      },
      "/debug": {
        target: "http://localhost:8787",
        changeOrigin: true,
      },
    },
  },
});
