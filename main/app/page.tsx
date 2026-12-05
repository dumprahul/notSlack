import { SiteNav } from "./components/SiteNav";
import { Hero } from "./components/Hero";
import { TrustedBy } from "./components/TrustedBy";
import { Problem } from "./components/Problem";
import { Features } from "./components/Features";
import { BuildingBlocks } from "./components/BuildingBlocks";
import { ProductShowcase } from "./components/ProductShowcase";
import { Faq } from "./components/Faq";

export default function Home() {
  return (
    <>
      <SiteNav />
      <main className="flex flex-col">
        <Hero />
        <TrustedBy />
        <Problem />
        <Features />
        <BuildingBlocks />
        <ProductShowcase />
        <Faq />
        <section id="footer" />
        <section id="faq" />
        <section id="footer" />
      </main>
    </>
  );
}
