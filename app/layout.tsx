import type { Metadata, Viewport } from "next";
import { normalizeBasePath } from "@/lib/base-path";
import "./globals.css";

const FONT_FACES = [
  ["Noto Sans SC", "400", "noto-sans-sc-400.woff2"],
  ["Noto Sans SC", "500", "noto-sans-sc-500.woff2"],
  ["Noto Sans SC", "600", "noto-sans-sc-600.woff2"],
  ["Inter", "400", "inter-400.woff2"],
  ["Inter", "500", "inter-500.woff2"],
  ["Inter", "600", "inter-600.woff2"],
] as const;

function fontFaceCss(): string {
  const base = normalizeBasePath(process.env.BASE_PATH || process.env.NEXT_PUBLIC_BASE_PATH);
  return FONT_FACES.map(([family, weight, file]) => {
    const url = `${base}/fonts/${file}`;
    return `@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};font-display:swap;src:url("${url}") format("woff2");}`;
  }).join("");
}

const themeScript = `(function(){try{var t=localStorage.getItem("board-theme");var dark=t!=="light";document.documentElement.classList.toggle("dark",dark);document.documentElement.dataset.theme=dark?"dark":"light";document.documentElement.style.colorScheme=dark?"dark":"light";var d=localStorage.getItem("board-distance");if(d==="wall"||d==="far"||d==="near"){document.documentElement.dataset.distance=d;}}catch(e){}})();`;

export const metadata: Metadata = {
  title: "机场看板",
  description: "中国内地民用运输机场及香港（HKG）、澳门（MFM）的出发与到达看板。默认郑州新郑（CGO），时刻为当地时间。",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0B0B0D",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-Hans" className="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <style dangerouslySetInnerHTML={{ __html: fontFaceCss() }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
