import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "cg.fordiv.gestion",
  appName: "FORDIV Gestion",
  webDir: "dist",
  android: {
    // autorise la synchro vers un serveur http:// sur le Wi-Fi local (ex. PC du point de vente)
    allowMixedContent: true,
  },
  server: {
    androidScheme: "https",
    cleartext: true,
  },
};

export default config;
