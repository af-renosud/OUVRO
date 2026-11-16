import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { runInNewContext } from "node:vm";
import { createRequire } from "node:module";

// Exercise the real API module with only device hardware/storage mocked.
const compiled = build({
  entryPoints: ["client/lib/signoff-api.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  write: false,
  plugins: [
    {
      name: "device-boundaries",
      setup(b) {
        b.onResolve(
          {
            filter:
              /^(react-native|expo-file-system(?:\/legacy)?|expo-image-picker|expo-document-picker|@react-native-async-storage\/async-storage|\.\/query-client)$/,
          },
          (args) => ({ path: args.path, external: true }),
        );
      },
    },
  ],
});

async function setup(
  options: {
    denied?: boolean;
    cancelled?: boolean;
    size?: number;
    copyFails?: boolean;
    mime?: string;
  } = {},
) {
  const calls: string[] = [];
  const size = options.size ?? 100;
  const fs = {
    documentDirectory: "file:///documents/",
    async getInfoAsync() {
      return { exists: true, size };
    },
    async makeDirectoryAsync() {
      calls.push("mkdir");
    },
    async copyAsync() {
      calls.push("copy");
      if (options.copyFails) throw new Error("Storage full");
    },
  };
  const mocks: Record<string, unknown> = {
    "react-native": { Platform: { OS: "ios" } },
    "expo-file-system/legacy": fs,
    "expo-file-system": { File: class {} },
    "expo-document-picker": {},
    "@react-native-async-storage/async-storage": {},
    "./query-client": {
      getApiUrl: () => {
        throw new Error("No network allowed");
      },
    },
    "expo-image-picker": {
      async requestCameraPermissionsAsync() {
        calls.push("permission");
        return { granted: !options.denied };
      },
      async launchCameraAsync() {
        calls.push("camera");
        return {
          canceled: !!options.cancelled,
          assets: [
            {
              uri: "file:///cache/photo.jpg",
              mimeType: options.mime ?? "image/jpeg",
            },
          ],
        };
      },
    },
  };
  const module = { exports: {} as { takeSignoffPhoto: () => Promise<any> } };
  const require = createRequire(import.meta.url);
  runInNewContext((await compiled).outputFiles[0].text, {
    module,
    exports: module.exports,
    require: (name: string) => (name in mocks ? mocks[name] : require(name)),
    console,
    setTimeout,
    clearTimeout,
  });
  return { capture: module.exports.takeSignoffPhoto, calls };
}

test("camera denial does not open camera, retain files or use network", async () => {
  const f = await setup({ denied: true });
  await assert.rejects(f.capture(), /Camera access is disabled/);
  assert.deepEqual(f.calls, ["permission"]);
});
test("camera cancellation leaves draft attachment list unchanged", async () => {
  const f = await setup({ cancelled: true });
  assert.equal(await f.capture(), null);
  assert.deepEqual(f.calls, ["permission", "camera"]);
});
test("camera photo is copied to durable storage before it is returned", async () => {
  const f = await setup();
  const photo = await f.capture();
  assert.match(photo.uri, /^file:\/\/\/documents\/ouvro_signoff_files\//);
  assert.equal(photo.mimeType, "image/jpeg");
  assert.equal(photo.size, 100);
  assert.match(photo.name, /\.jpg$/);
  assert.deepEqual(f.calls, ["permission", "camera", "mkdir", "copy"]);
});
test("oversized and unsupported camera photos are not retained", async () => {
  for (const options of [
    { size: 15 * 1024 * 1024 + 1 },
    { mime: "image/heic" },
  ]) {
    const f = await setup(options);
    await assert.rejects(f.capture());
    assert.ok(!f.calls.includes("copy"));
  }
});
test("storage failure does not return a falsely retained attachment", async () => {
  const f = await setup({ copyFails: true });
  await assert.rejects(f.capture(), /Storage full/);
});
