import { Wordmark } from "@/components/wordmark";
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { NightToggle } from "@/components/appearance";
import { useEffect, useState } from "react";
import {
  ChevronRight,
  Menu,
  Languages,
  Film,
  History,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { studioSections, StudioSearch, LocalStatus } from "@/components/studio-navigation";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

// Slim indeterminate bar shown while the router resolves a navigation
// (lazy route chunks, loaders). Appears only after a short beat so instant
// navigations never flash it.
function RoutePendingBar() {
  const status = useRouterState({ select: (s) => s.status });
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (status !== "pending") {
      setVisible(false);
      return;
    }
    const t = window.setTimeout(() => setVisible(true), 90);
    return () => window.clearTimeout(t);
  }, [status]);
  if (!visible) return null;
  return <div className="route-progress" role="progressbar" aria-label="Loading page" />;
}

export function AppShell({
  children,
  wide = false,
}: {
  children?: React.ReactNode;
  /** Full-width layout for immersive tool pages (e.g. the dubbing studio). */
  wide?: boolean;
}) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const searchState = useRouterState({
    select: (s) => s.location.search as Record<string, unknown>,
  });
  const navigate = useNavigate();
  const go = (to: string) => {
    setOpen(false);
    void navigate({ to });
  };
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    // Restore the last sidebar choice on desktop (client-only shell).
    try {
      return localStorage.getItem("subtitleos.sidebar") === "collapsed";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("subtitleos.sidebar", collapsed ? "collapsed" : "open");
    } catch {
      /* best-effort */
    }
  }, [collapsed]);

  const navSections = studioSections;
  const currentTool = studioSections
    .flatMap((section) => [...section.items])
    .find(
      (item) =>
        pathname === item.to ||
        // Project pages are part of AI Dubbing — keep its nav item lit.
        (item.to === "/dub" && pathname.startsWith("/dub/projects/")),
    );

  const navigation = (
    <nav
      aria-label="Studio navigation"
      className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pr-1 pb-3"
    >
      {navSections.map((section) => (
        <div key={section.label} className="space-y-0.5">
          <div className="mb-1 flex items-center gap-2 px-3 pb-0.5 text-[10px] font-extrabold uppercase text-muted-foreground">
            <span className="h-px w-3 bg-border" />
            {section.label}
          </div>
          {section.items.map((item) => {
            const itemSearch = (item as { search?: Record<string, string> }).search;
            const active =
              pathname === item.to &&
              (!itemSearch || Object.entries(itemSearch).every(([k, v]) => searchState?.[k] === v));
            return (
              <Button
                variant="ghost"
                type="button"
                key={`${item.to}:${item.label}`}
                onClick={() => go(item.to)}
                aria-current={active ? "page" : undefined}
                title={item.label}
                className={`studio-nav-item flex w-full min-h-12 min-w-0 items-center gap-3 rounded-lg px-3 py-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-9 md:py-1.5 ${active ? "studio-nav-active" : "text-foreground/85 hover:bg-accent"}`}
              >
                <item.icon className="h-5 w-5 shrink-0 md:h-4 md:w-4" />
                <span className="min-w-0 flex-1 break-words text-left">{item.label}</span>
              </Button>
            );
          })}
        </div>
      ))}
    </nav>
  );

  return (
    <div className="app-shell relative min-h-dvh bg-background text-foreground">
      <RoutePendingBar />
      <a
        href="#studio-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-background focus:p-3 focus:text-foreground focus:ring-2 focus:ring-ring"
      >
        Skip to workspace
      </a>

      <header className="app-header sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
        <div className="flex h-16 items-center justify-between gap-3 px-3 md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-12 shrink-0 md:hidden"
                  aria-label="Open menu"
                >
                  <Menu className="size-5" />
                </Button>
              </SheetTrigger>
              <SheetContent
                side="left"
                aria-describedby={undefined}
                className="mobile-menu flex h-dvh w-[min(22rem,calc(100vw-2rem))] flex-col gap-6 p-4"
              >
                <SheetTitle className="flex min-h-12 items-center gap-3 border-b-2 border-border pb-3 pr-14">
                  <Wordmark />
                </SheetTitle>
                {navigation}
              </SheetContent>
            </Sheet>
            <Button
              variant="ghost"
              onClick={() => go("/")}
              aria-label="SubtitleOS home"
              className="studio-logo min-w-0 p-0 hover:bg-transparent"
            >
              <Wordmark className="text-2xl sm:text-3xl" />
            </Button>
            <div className="hidden items-center gap-3 border-l border-border pl-5 text-xs text-muted-foreground lg:flex">
              <span>Studio</span>
              <ChevronRight className="size-3" />
              <span className="text-foreground">{currentTool?.label ?? "Workspace"}</span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 md:gap-4">
            <LocalStatus />
            <StudioSearch />
            <NightToggle />
            <Button
              variant="ghost"
              size="icon"
              title="Settings & Privacy"
              aria-label="Open settings and privacy"
              className="hidden md:inline-flex"
              onClick={() => go("/settings")}
            >
              <Settings className="size-4" />
            </Button>
          </div>
        </div>
      </header>
      <div className="app-layout flex gap-0">
        <aside
          className={`studio-sidebar hidden border-r border-border bg-card/35 px-3 py-4 md:sticky md:top-16 md:flex md:h-[calc(100dvh-4.125rem)] md:shrink-0 md:flex-col md:self-start ${collapsed ? "md:w-20" : "md:w-60"}`}
        >
          <Button
            variant="ghost"
            size="icon"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setCollapsed((value) => !value)}
            className="mb-2 self-end"
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" />
            ) : (
              <PanelLeftClose className="size-4" />
            )}
          </Button>
          <div
            className={
              collapsed
                ? "studio-navigation-collapsed flex min-h-0 flex-1 flex-col"
                : "flex min-h-0 flex-1 flex-col"
            }
          >
            {navigation}
          </div>
        </aside>
        <main
          id="studio-content"
          key={pathname}
          className="studio-content studio-page-enter min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8"
        >
          <div className={wide ? "h-full" : "mx-auto max-w-6xl"}>{children ?? <Outlet />}</div>
        </main>
      </div>
      <nav
        aria-label="Quick navigation"
        className="studio-bottom-dock fixed inset-x-0 bottom-0 z-40 flex items-center justify-around border-t border-border bg-card px-2 py-1.5 md:hidden"
      >
        {[
          { to: "/app", label: "Subtitles", icon: Languages },
          { to: "/dub", label: "Dubbing", icon: Film },
          { to: "/history", label: "History", icon: History },
        ].map((item) => (
          <Button
            key={item.to}
            variant="ghost"
            onClick={() => go(item.to)}
            aria-current={pathname === item.to ? "page" : undefined}
            className={`h-13 min-w-16 flex-col gap-1 px-2 text-[10px] ${pathname === item.to ? "border-2 border-foreground bg-comic-yellow font-bold text-foreground shadow-[2px_2px_0_var(--ink)]" : "text-muted-foreground"}`}
          >
            <item.icon className="size-5" />
            {item.label}
          </Button>
        ))}
        <Button
          variant="ghost"
          onClick={() => setOpen(true)}
          className="h-14 min-w-16 flex-col gap-1 px-2 text-[10px] text-muted-foreground"
        >
          <Menu className="size-5" />
          All tools
        </Button>
      </nav>
    </div>
  );
}
