const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
const existing = config.resolver.blockList;
// Workflow logs are transient and can disappear during Metro's initial crawl.
config.resolver.blockList = [
  ...(Array.isArray(existing) ? existing : existing ? [existing] : []),
  /[/\\]\.local[/\\]state[/\\].*/,
];

module.exports = config;