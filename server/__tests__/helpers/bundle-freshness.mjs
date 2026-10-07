import { build } from "esbuild";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Keep aligned with the frozen server:build command; the production test checks it.
export const SERVER_BUILD_COMMAND =
  "esbuild server/index.ts --platform=node --packages=external --bundle --format=esm --outdir=server_dist";

export async function checkBundleFreshness({
  root,
  entryPoint = "server/index.ts",
  bundlePath = "server_dist/index.js",
}) {
  const temporary = await mkdtemp(join(tmpdir(), "ouvro-bundle-check-"));
  try {
    // Compile only: no server execution, environment loading or network calls.
    await build({
      absWorkingDir: root,
      entryPoints: [entryPoint],
      platform: "node",
      packages: "external",
      bundle: true,
      format: "esm",
      outfile: join(temporary, "index.js"),
      logLevel: "silent",
    });
    let actual;
    try {
      actual = await readFile(join(root, bundlePath));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      throw new Error(
        `Missing production bundle: ${bundlePath}. Run npm run server:build and include the generated bundle.`,
      );
    }
    const expected = await readFile(join(temporary, "index.js"));
    if (!actual.equals(expected)) {
      throw new Error(
        `Stale production bundle: ${bundlePath} differs from current source/build output. Run npm run server:build, review and include the generated bundle, then rerun the check.`,
      );
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
