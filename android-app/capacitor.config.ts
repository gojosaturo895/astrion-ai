import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.astrionai.app",
  appName: "ASTRION AI",
  webDir: "www",
  server: {
    url: "https://www.astrion-ai.com",
    cleartext: false,
    androidScheme: "https",
    allowNavigation: [
      "www.astrion-ai.com",
      "astrion-ai.com",
      "checkout.stripe.com",
      "*.supabase.co"
    ]
  },
  android: {
    backgroundColor: "#080b14",
    allowMixedContent: false
  }
};

export default config;
