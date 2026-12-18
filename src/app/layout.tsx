import type { Metadata, Viewport } from "next";
import "./globals.css";

/* ---------------- META ---------------- */

export const metadata: Metadata = {
  title: {
    default: "Vivienne",
    template: "%s · Vivienne",
  },
  description:
    "Vivienne is your local workspace for conversations, project memory and creative work.",
  applicationName: "Vivienne",
  keywords: [
    "Vivienne",
    "CodexForge",
    "AI workspace",
    "AI creation platform",
    "local-first",
    "AI planning",
    "AI execution",
  ],
  authors: [{ name: "CodexForge" }],
  creator: "CodexForge",
  openGraph: {
    title: "Vivienne",
    description:
      "Local-first personal AI workspace for bounded planning, creation, review, validation, and safe execution.",
    siteName: "Vivienne",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Vivienne",
    description:
      "Local-first personal AI workspace for bounded planning, creation, review, validation, and safe execution.",
  },
  robots: {
    index: true,
    follow: true,
  },
};

/* ---------------- VIEWPORT ---------------- */

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#151518",
};

/* ---------------- LAYOUT ---------------- */

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  );
}
