import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FullSnap — 웹페이지를 선명하게, 한 번에",
  description: "웹페이지 전체를 초고화질 PNG 또는 PDF로 저장하세요.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
