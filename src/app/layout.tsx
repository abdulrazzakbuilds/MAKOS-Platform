import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

export const metadata: Metadata = {
  metadataBase: new URL("http://localhost:3000"),
  title: {
    default: "MAKOS - Multi-Agent Knowledge Operating System",
    template: "%s · MAKOS",
  },
  description:
    "MAKOS is the operating system for AI and humans - one governed environment where an organisation's knowledge, data, agents and automations work end to end. Local-first, on-premise capable. Powered by Z.ai GLM.",
  keywords: [
    "MAKOS",
    "Multi-Agent Knowledge Operating System",
    "Agent OS",
    "AI operating system",
    "knowledge base",
    "agents",
    "automations",
    "data intelligence",
  ],
  authors: [{ name: "MAKOS" }],
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/makos-logo-emblem.png", type: "image/png", sizes: "1024x1024" },
    ],
  },
  openGraph: {
    title: "MAKOS - Multi-Agent Knowledge Operating System",
    description:
      "The operating system for AI and humans. Knowledge, data, agents and automations in one governed environment.",
    siteName: "MAKOS",
    type: "website",
    images: [{ url: "/makos-logo-emblem.png", width: 1024, height: 1024 }],
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f6f8" },
    { media: "(prefers-color-scheme: dark)", color: "#02040a" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "(function(){try{var t=localStorage.getItem('makos.deckTheme')||'bright';var a=localStorage.getItem('makos.deckAccent');var r=document.documentElement;if(t==='bright'){r.setAttribute('data-makos-theme','bright');r.classList.remove('dark')}else{r.setAttribute('data-makos-theme','dark');r.classList.add('dark')}if(a&&/^[#][0-9a-fA-F]{6}$/.test(a)){r.style.setProperty('--mk-accent-user',a)}}catch(e){}})()",
          }}
        />
      </head>
      <body className="min-h-dvh antialiased">
        {children}
        <Toaster />
      </body>
    </html>
  );
}
