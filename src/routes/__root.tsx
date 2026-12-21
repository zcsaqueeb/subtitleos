import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { installLinkPreviewMask } from "../lib/link-preview-mask";
import { OfflineBanner } from "@/components/offline-banner";
import { Toaster } from "sonner";
import { StudioSecurity } from "@/components/studio-security";
import { Button } from "@/components/ui/button";
import { AppearanceProvider } from "@/components/appearance";
import { SplashScreen } from "@/components/splash-screen";
import { CrashGuard, useCrashHandlers } from "@/components/crash-guard";
import { hydrateUserConnectors } from "@/lib/user-connectors";

function NotFoundComponent() {
  return (
    <div className="manga-halftone flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="comic-panel max-w-md bg-card p-8 text-center">
        <span className="comic-badge inline-block bg-comic-yellow px-3 py-1 font-display text-sm tracking-wider text-foreground">
          MISSING PANEL!
        </span>
        <h1 className="mt-4 font-display text-8xl leading-none text-comic-red">404</h1>
        <h2 className="mt-3 font-heading text-xl uppercase text-foreground">Page not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Button asChild>
            <Link to="/">Go home</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="manga-halftone flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="comic-panel max-w-md bg-card p-8 text-center">
        <span className="comic-badge inline-block bg-destructive px-3 py-1 font-display text-sm tracking-wider text-destructive-foreground">
          PLOT TWIST!
        </span>
        <h1 className="mt-4 font-heading text-2xl uppercase text-foreground">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong on our end. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button
            onClick={() => {
              router.invalidate();
              reset();
            }}
          >
            Try again
          </Button>
          <Button asChild variant="outline">
            <a href="/">Go home</a>
          </Button>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: "#FFFFFF" },
      { title: "SubtitleOS — AI subtitle translation, reimagined" },
      {
        name: "description",
        content:
          "Cinematic-grade AI subtitle translation for 100+ languages. Transcribe, translate, dub, and burn subtitles in one studio.",
      },
      { name: "author", content: "SubtitleOS" },
      { property: "og:site_name", content: "SubtitleOS" },
      { property: "og:title", content: "SubtitleOS — AI subtitle translation, reimagined" },
      {
        property: "og:description",
        content: "Cinematic-grade AI subtitle translation for 100+ languages.",
      },
      { property: "og:type", content: "website" },
      { property: "og:url", content: "https://subtitleos.com/" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "SubtitleOS — AI subtitle translation, reimagined" },
      {
        name: "twitter:description",
        content: "Cinematic-grade AI subtitle translation for 100+ languages.",
      },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Archivo+Black&family=Bangers&family=Nunito+Sans:wght@400;500;600;700;800&family=Space+Mono:wght@400;700&display=swap",
      },
      { rel: "stylesheet", href: appCss },
      { rel: "canonical", href: "https://subtitleos.com/" },
      { rel: "manifest", href: "/manifest.json" },
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      { rel: "alternate icon", type: "image/png", href: "/favicon.png" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "Organization",
          name: "SubtitleOS",
          url: "https://subtitleos.com/",
        }),
      },
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "WebSite",
          name: "SubtitleOS",
          url: "https://subtitleos.com/",
        }),
      },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent as never,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
        {/* Apply the stored day/night theme before first paint so night users
            never see a light flash under the splash. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              'try{if(localStorage.getItem("subtitleos.appearance")==="night")document.documentElement.classList.add("dark")}catch(e){}',
          }}
        />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  // Hide the browser status-bar URL preview while hovering links.
  useEffect(() => installLinkPreviewMask(), []);

  // Decrypt the user's saved connector keys into the in-memory cache as early
  // as possible so dubbing/connector UI shows the saved keys right away.
  useEffect(() => {
    void hydrateUserConnectors();
  }, []);

  // Turn uncaught async failures into toasts instead of silent breakage.
  useCrashHandlers();

  useEffect(() => {
    document.documentElement.removeAttribute("data-theme");
    try {
      localStorage.removeItem("subtitleos.theme");
      localStorage.removeItem("subtitleos.theme.custom");
    } catch {
      // ignore storage errors
    }
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <AppearanceProvider>
        <SplashScreen />
        <StudioSecurity />
        <OfflineBanner />
        <CrashGuard>
          <Outlet />
        </CrashGuard>
        <Toaster position="bottom-right" richColors closeButton />
      </AppearanceProvider>
    </QueryClientProvider>
  );
}
