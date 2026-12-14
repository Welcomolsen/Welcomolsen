/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  // chemins relatifs : la même build sert le web et l'APK Android (Capacitor)
  base: "./",
  plugins: [
    react(),
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      includeAssets: ["favicon.png", "logo.png", "logo-full.png"],
      manifest: {
        name: "FORDIV Gestion",
        short_name: "FORDIV",
        description: "Ventes, stock, lots et crédits clients — fonctionne sans connexion",
        lang: "fr",
        theme_color: "#2f5a2a",
        background_color: "#f6f6f2",
        display: "standalone",
        start_url: ".",
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
          { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        // l'application entière est mise en cache : elle s'ouvre sans réseau
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        navigateFallback: "index.html",
      },
    }),
  ],
  test: {
    environment: "node",
    setupFiles: ["fake-indexeddb/auto"],
  },
});
