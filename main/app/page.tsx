import { SiteNav } from "./components/SiteNav";
import { Hero } from "./components/Hero";
import { TrustedBy } from "./components/TrustedBy";
import { Problem } from "./components/Problem";
import { Features } from "./components/Features";
import { BuildingBlocks } from "./components/BuildingBlocks";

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
        <section id="product" />
        <section id="faq" />
        <section id="footer" />
      </main>
    </>
  );
}
