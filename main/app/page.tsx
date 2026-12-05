import { SiteNav } from "./components/SiteNav";
import { Hero } from "./components/Hero";
import { TrustedBy } from "./components/TrustedBy";

export default function Home() {
  return (
    <>
      <SiteNav />
      <main className="flex flex-col">
        <Hero />
        <TrustedBy />
        <section id="problem" />
        <section id="features" />
        <section id="blocks" />
        <section id="product" />
        <section id="faq" />
        <section id="footer" />
      </main>
    </>
  );
}
