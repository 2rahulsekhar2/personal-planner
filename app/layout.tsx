import type { Metadata, Viewport } from "next";
import "./globals.css";
import Sky from "@/components/Sky";

export const metadata: Metadata = {
  title: "Personal Planner",
  description: "Appointments, tasks and reminders",
  manifest: "/manifest.webmanifest",
  // SVG for browsers that take it, .ico for those that do not; the Apple icon is full-bleed because iOS rounds it itself.
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/favicon.ico", sizes: "48x48" }],
    apple: "/apple-touch-icon.png",
  },
  appleWebApp: { capable: true, title: "Planner", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f3f8" },
    { media: "(prefers-color-scheme: dark)", color: "#070709" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Apply the saved look before first paint to avoid a flash. The same rule as applyTheme in lib/theme.ts:
            a fixed sky hour sets the theme from that hour; light or dark is kept; otherwise light while the sun is up. */}
        <script dangerouslySetInnerHTML={{ __html: `try{var d=document.documentElement,h=localStorage.getItem("sky-hour"),t=localStorage.getItem("theme"),n=new Date(),x;if(h!==null&&h!==""&&isFinite(+h)){x=+h%24;d.dataset.skyHour=x}else if(t==="light"||t==="dark"){d.dataset.theme=t}else{x=n.getHours()+n.getMinutes()/60}if(x!==undefined)d.dataset.theme=x>=6&&x<18?"light":"dark"}catch(e){}` }} />
      </head>
      <body><Sky />{children}</body>
    </html>
  );
}
