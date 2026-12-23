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

export type WebsiteLanguage =
  | "auto"
  | "html-css-js"
  | "php"
  | "react"
  | "python"
  | "nodejs"
  | "single-html";

export type WebsiteFile = {
  path: string;
  language: string;
  content: string;
};

export type WebsitePack = {
  title: string;
  summary: string;
  html: string;
  files?: WebsiteFile[];
  stack?: WebsiteLanguage;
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
