import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ASTRION AI — Intelligent Assistant",
  description: "Meet ASTRION AI, your intelligent AI assistant powered by Gemini.",
  applicationName: "ASTRION AI",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
