// Metro owns the public development origin. Keep /api on that same origin,
// especially the browser-bound OAuth callback; never let it fall through to HTML.
const http = require("node:http");

function createDevApiProxy(port = 5000) {
  return (req, res, next) => {
    const pathname = (req.url || "").split("?")[0];
    if (
      pathname !== "/archidoc-dev-rooms" &&
      pathname !== "/archidoc-pilot" &&
      pathname !== "/api" &&
      !pathname.startsWith("/api/")
    )
      return next();
    const upstream = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: req.url,
        method: req.method,
        headers: req.headers,
      },
      (response) => {
        res.writeHead(response.statusCode || 502, response.headers);
        response.pipe(res);
        response.on("error", () => res.destroy());
      },
    );
    upstream.setTimeout(30_000, () => upstream.destroy());
    upstream.on("error", () => {
      // Never log callback queries, cookies, authorization headers or bodies.
      if (res.headersSent) return res.destroy();
      res.writeHead(502, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify({ error: "DEVELOPMENT_API_UNAVAILABLE" }));
    });
    req.on("aborted", () => upstream.destroy());
    res.on("close", () => {
      if (!res.writableEnded) upstream.destroy();
    });
    req.pipe(upstream);
  };
}

module.exports = { createDevApiProxy };
