import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "StockMind AI — Stock Content Intelligence Platform",
  description:
    "Futuristic AI stock content intelligence, inspection, metadata, and creator operations workspace.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body
        suppressHydrationWarning
        className="min-h-screen antialiased selection:bg-violet-500/30 selection:text-cyan-200"
      >
        {children}
      </body>
    </html>
  );
}
