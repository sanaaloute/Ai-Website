import Navbar from "@/components/landing/Navbar";
import PromptInput from "@/components/landing/PromptInput";
import Footer from "@/components/landing/Footer";
import HomePageTitle from "@/components/landing/HomePageTitle";
import OngoingGenerations from "@/components/landing/OngoingGenerations";
import BfValueStrip from "@/components/landing/BfValueStrip";

export default function HomePageContent() {
  return (
    <main className="relative flex flex-col overflow-x-hidden">
      <Navbar />
      {/* First viewport: navbar spacer + hero fill the full 100vh, so the
          footer starts at the bottom edge and only appears on scroll. */}
      <div className="flex min-h-screen flex-col">
        {/* Clears fixed navbar */}
        <div aria-hidden className="h-16 sm:h-[4.2rem]" />

        <div className="mx-auto flex w-full min-w-0 max-w-5xl flex-1 flex-col px-4 sm:px-6 md:px-8 lg:px-10">
          {/* Hero: title + prompt input */}
          <section
            aria-label="Start building"
            className="flex w-full flex-1 flex-col items-center justify-center pb-20 pt-8 sm:pb-24"
          >
            <HomePageTitle />
            <PromptInput />
          </section>
        </div>
      </div>

      <BfValueStrip />

      {/* In-flight generations survive tab/browser closes server-side; this
          section lets a returning user re-attach to or cancel them. */}
      <OngoingGenerations />

      <Footer />
    </main>
  );
}
