export type WebsiteTemplate =
  | "auto"
  | "aitool"
  | "landing"
  | "ecommerce"
  | "portfolio"
  | "saas"
  | "restaurant"
  | "dashboard";

export type WebsiteTheme =
  | "auto"
  | "dark-glass"
  | "clean-light"
  | "neon-cyber"
  | "minimal";

export type WebsitePack = {
  title: string;
  summary: string;
  html: string;
  template: WebsiteTemplate;
  theme: WebsiteTheme;
  isAiTool?: boolean;
};

export type SavedWebsiteItem = {
  id: string;
  chatId: string;
  websitePack: WebsitePack;
  updatedAt?: string;
};
