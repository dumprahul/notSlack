import { SiteNav } from "./components/SiteNav";
import { Hero } from "./components/Hero";
import { TrustedBy } from "./components/TrustedBy";
import { Problem } from "./components/Problem";
import { Features } from "./components/Features";

export default function Home() {
  return (
    <>
      <SiteNav />
      <main className="flex flex-col">
        <Hero />
        <TrustedBy />
        <Problem />
        <Features />
        <section id="blocks" />
        <section id="product" />
        <section id="faq" />
        <section id="footer" />
      </main>
    </>
  );
}
