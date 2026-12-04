import type { Metadata, Viewport } from "next";
import "./globals.css";

const themeScript = `(function(){try{var t=localStorage.getItem("board-theme");var dark=t!=="light";document.documentElement.classList.toggle("dark",dark);document.documentElement.dataset.theme=dark?"dark":"light";document.documentElement.style.colorScheme=dark?"dark":"light";var d=localStorage.getItem("board-distance");if(d==="wall"||d==="far"||d==="near"){document.documentElement.dataset.distance=d;}}catch(e){}})();`;

export const metadata: Metadata = {
  title: "机场看板",
  description: "中国内地民用运输机场及香港、澳门的出港与进港看板。默认郑州新郑，时刻为当地时间。",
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
      </head>
      <body>{children}</body>
    </html>
  );
}
