import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GQR — one QR for your shop's menu and loyalty",
  description:
    "Digital menu and visit-based loyalty stamps for local food businesses and salons.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
