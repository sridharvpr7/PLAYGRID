import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const basePath = process.env.VITE_BASE_PATH || "/kabbadi-pro/app/";

export default defineConfig({
  plugins: [react()],
  base: basePath,
  build: {
    outDir: "dist",
    assetsDir: "assets",
    sourcemap: false
  }
});
