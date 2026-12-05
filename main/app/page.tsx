import { SiteNav } from "./components/SiteNav";
import { Hero } from "./components/Hero";
import { TrustedBy } from "./components/TrustedBy";
import { Problem } from "./components/Problem";
import { Features } from "./components/Features";
import { BuildingBlocks } from "./components/BuildingBlocks";
import { ProductShowcase } from "./components/ProductShowcase";
import { Faq } from "./components/Faq";
import { FooterCta } from "./components/FooterCta";
import { SiteFooter } from "./components/SiteFooter";
import { ScrollProgress } from "./components/ScrollProgress";

export default function Home() {
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:bg-ink focus:px-4 focus:py-2 focus:font-mono focus:text-sm focus:text-paper"
      >
        Skip to content
      </a>
      <ScrollProgress />
      <SiteNav />
      <main id="main" className="flex flex-col">
        <Hero />
        <TrustedBy />
        <Problem />
        <Features />
        <BuildingBlocks />
        <ProductShowcase />
        <Faq />
        <FooterCta />
      </main>
      <SiteFooter />
    </>
  );
}
