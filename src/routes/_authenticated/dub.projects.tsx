// Multi-Character Studio has been merged into the unified AI Dubbing page
// (/dub — "Multi-Character Studio" tab). This route only redirects old
// links and bookmarks so nothing breaks.

import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/dub/projects")({
  beforeLoad: () => {
    throw redirect({
      to: "/dub",
      search: { tab: "characters" },
      replace: true,
    });
  },
});
