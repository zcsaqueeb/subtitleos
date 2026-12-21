import { NightToggle } from "@/components/appearance";
import { Wordmark } from "@/components/wordmark";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { ReactNode } from "react";
import { Button } from "@/components/ui/button";

export function MarketingPage({
  eyebrow,
  title,
  lede,
  children,
}: {
  eyebrow: string;
  title: ReactNode;
  lede?: string;
  children: ReactNode;
}) {
  return (
    <div className="marketing-page min-h-screen bg-background text-foreground">
      <header className="marketing-header sticky top-0 z-40">
        <div className="mx-auto flex min-h-18 max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link to="/" aria-label="SubtitleOS home">
            <Wordmark />
          </Link>
          <div className="flex gap-2">
            <NightToggle />
            <Button asChild variant="ghost">
              <Link to="/">
                <ArrowLeft />
                Home
              </Link>
            </Button>
            <Button asChild className="hidden sm:inline-flex">
              <Link to="/app">
                Open studio
                <ArrowUpRight />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-5 pb-20 pt-10 sm:px-8 sm:pt-16">
        <div className="border-b-2 border-border pb-8">
          <span className="comic-badge inline-block bg-comic-yellow px-3 py-1 text-xs font-bold uppercase">
            {eyebrow}
          </span>
          <h1 className="mt-5 font-display text-4xl leading-tight sm:text-6xl">{title}</h1>
          {lede && (
            <p className="mt-5 max-w-2xl text-base leading-relaxed text-muted-foreground">{lede}</p>
          )}
        </div>

        <div className="marketing-content mt-8 max-w-none text-sm text-foreground/80 sm:text-base [&_h2]:mt-10 [&_h2]:mb-3 [&_h2]:font-display [&_h2]:text-3xl [&_h2]:text-foreground [&_h3]:mt-8 [&_h3]:mb-2 [&_h3]:font-display [&_h3]:text-2xl [&_h3]:text-foreground [&_p]:my-4 [&_p]:leading-relaxed [&_ul]:my-4 [&_ul]:list-disc [&_ul]:pl-6 [&_li]:my-1.5 [&_a]:underline-offset-4 hover:[&_a]:underline [&_strong]:text-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_pre]:my-4 [&_pre]:overflow-x-auto [&_pre]:rounded-sm [&_pre]:border-2 [&_pre]:border-border [&_pre]:bg-card [&_pre]:p-4 [&_pre]:text-xs [&_pre_code]:bg-transparent [&_pre_code]:p-0">
          {children}
        </div>
      </main>

      <footer className="border-t-2 border-border py-8">
        <div className="mx-auto max-w-6xl px-4 text-center text-xs text-muted-foreground">
          © {new Date().getFullYear()} SubtitleOS. All rights reserved.
        </div>
      </footer>
    </div>
  );
}
