// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");
const eslintPluginPrettierRecommended = require("eslint-plugin-prettier/recommended");

module.exports = defineConfig([
  expoConfig,
  eslintPluginPrettierRecommended,
  {
    // Build outputs are verified by the build, not source lint rules.
    // Diffing minified Metro bundles through prettier/prettier can stall lint.
    ignores: [
      "dist/**",
      "static-build/**",
      "server_dist/**",
      ".cache/**",
      ".local/**",
      ".config/**",
      ".upm/**",
    ],
  },
]);
