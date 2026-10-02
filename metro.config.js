const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
const { createDevApiProxy } = require("./server/dev-api-proxy.cjs");
const previousEnhancer = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const metro = previousEnhancer
    ? previousEnhancer(middleware, server)
    : middleware;
  const proxy = createDevApiProxy(Number(process.env.PORT || 5000));
  return (req, res, next) => proxy(req, res, () => metro(req, res, next));
};
const existing = config.resolver.blockList;
// Replit logs and tooling folders can disappear while Metro crawls/watches them.
// They are not app source; watching their temporary directories can crash Metro.
config.resolver.blockList = [
  ...(Array.isArray(existing) ? existing : existing ? [existing] : []),
  /[/\\]\.local[/\\]state[/\\].*/,
  /[/\\]\.local[/\\](?:skills|secondary_skills)[/\\].*/,
];

module.exports = config;
