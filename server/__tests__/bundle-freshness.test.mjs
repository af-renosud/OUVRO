import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkBundleFreshness,
  SERVER_BUILD_COMMAND,
} from "./helpers/bundle-freshness.mjs";

test("checked-in production bundle matches current source and build settings", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const manifest = JSON.parse(
    await readFile(join(root, "package.json"), "utf8"),
  );
  assert.equal(
    manifest.scripts["server:build"],
    SERVER_BUILD_COMMAND,
    "Server build settings changed: update the freshness checker to match before proceeding.",
  );
  await checkBundleFreshness({ root });
});

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "ouvro-bundle-fixture-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "entry.js"), 'export const value = "original";\n');
  await build({
    absWorkingDir: root,
    entryPoints: ["entry.js"],
    platform: "node",
    packages: "external",
    bundle: true,
    format: "esm",
    outfile: join(root, "bundle.js"),
    logLevel: "silent",
  });
  return { root, entryPoint: "entry.js", bundlePath: "bundle.js" };
}

test("matching fixture passes without changing the artifact", async (t) => {
  const options = await fixture(t);
  const before = await readFile(join(options.root, options.bundlePath));
  await checkBundleFreshness(options);
  assert.deepEqual(
    await readFile(join(options.root, options.bundlePath)),
    before,
  );
});

test("source drift fails without silently rebuilding the artifact", async (t) => {
  const options = await fixture(t);
  const before = await readFile(join(options.root, options.bundlePath));
  await writeFile(
    join(options.root, options.entryPoint),
    'export const value = "changed";\n',
  );
  await assert.rejects(
    checkBundleFreshness(options),
    /Stale production bundle.*npm run server:build/,
  );
  assert.deepEqual(
    await readFile(join(options.root, options.bundlePath)),
    before,
  );
});

test("missing artifact fails without recreating it", async (t) => {
  const options = await fixture(t);
  await rm(join(options.root, options.bundlePath));
  await assert.rejects(
    checkBundleFreshness(options),
    /Missing production bundle/,
  );
  await assert.rejects(readFile(join(options.root, options.bundlePath)), {
    code: "ENOENT",
  });
});

test("compilation errors fail rather than accepting the old artifact", async (t) => {
  const options = await fixture(t);
  const before = await readFile(join(options.root, options.bundlePath));
  await writeFile(join(options.root, options.entryPoint), "export const = ;");
  await assert.rejects(checkBundleFreshness(options), /Build failed/);
  assert.deepEqual(
    await readFile(join(options.root, options.bundlePath)),
    before,
  );
});
