import type { Metadata } from "next";
import { Lora, Space_Mono, Inter } from "next/font/google";
import "./globals.css";

const lora = Lora({
  variable: "--font-serif",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

const spaceMono = Space_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
  weight: ["400", "700"],
});

const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "notSlack — Treasury that runs by rules",
  description:
    "Programmatic finance for businesses. Set your money rules once, onchain, and every payment, swap and approval runs automatically inside them — operated from Slack.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${lora.variable} ${spaceMono.variable} ${inter.variable} h-full antialiased`}
      // Browser extensions add attributes to <html> before hydration; ignore those diffs (this element only).
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
