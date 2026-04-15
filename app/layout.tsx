import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TOMD — Everything to Markdown",
  description: "Convert PDFs, web pages, Word, PowerPoint, and CSV to LLM-ready Markdown",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="bg-white text-zinc-900 min-h-screen antialiased">
        {children}
      </body>
    </html>
  );
}
