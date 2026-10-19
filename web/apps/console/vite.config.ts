import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// API calls go to /v1 and are proxied to the console API in dev, so the browser sees one origin.
export default defineConfig({
  plugins: [react()],
  publicDir: "../../packages/ui/public",
  server: {
    port: Number(process.env.WEB_PORT ?? 5184),
    strictPort: true,
    proxy: { "/v1": process.env.API_URL ?? "http://localhost:8001" }
  }
});
