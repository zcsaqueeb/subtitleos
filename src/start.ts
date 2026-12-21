import { createStart, createMiddleware, createCsrfMiddleware } from "@tanstack/react-start";

import { renderErrorPage } from "./lib/error-page";
import { recordError } from "./lib/error-capture";

const errorMiddleware = createMiddleware().server(async ({ next, request }) => {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/lovable/")) {
    return next();
  }
  try {
    return await next();
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) {
      // h3 will serialize this into a generic `{"message":"HTTPError"}` 500 and
      // lose the stack — keep the real error around so server.ts can log it.
      const status = (error as { statusCode?: unknown }).statusCode;
      if (typeof status === "number" && status >= 500) recordError(error);
      throw error;
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// Same-origin protection for server-function RPC endpoints (required by
// TanStack Start; the app's own pages always send same-origin requests, so
// this only blocks cross-site callers).
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

export const startInstance = createStart(() => ({
  requestMiddleware: [errorMiddleware, csrfMiddleware],
}));
