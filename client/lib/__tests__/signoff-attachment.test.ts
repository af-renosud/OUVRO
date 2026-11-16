import { test } from "node:test";
import assert from "node:assert/strict";
import { nativeSignoffPart, validateSignoffFile } from "../signoff-attachment";
import { MAX_SIGNOFF_FILE } from "../../../shared/signoffs";
// Test the actual installed native Expo encoder, not browser FormData/fetch.
import { convertFormDataAsync } from "../../../node_modules/expo/src/winter/fetch/convertFormData";

const file = { name: "Site photo.jpg", mimeType: "image/jpeg", size: 4 };
const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const form = (part: unknown) =>
  ({ entries: () => [["file", part]] }) as unknown as FormData;

test("native Expo encoder rejects the old URI-only attachment", async () => {
  await assert.rejects(
    convertFormDataAsync(
      form({ uri: "file:///photo.jpg", name: file.name, type: file.mimeType }),
    ),
    /Unsupported FormDataPart implementation/,
  );
});

test("native Expo encoder preserves camera bytes, filename and MIME", async () => {
  const result = await convertFormDataAsync(
    form(nativeSignoffPart(file, async () => bytes)),
    "test-boundary",
  );
  const encoded = Buffer.from(result.body);
  assert.match(encoded.toString(), /name="file"; filename="Site%20photo.jpg"/);
  assert.match(encoded.toString(), /content-type: image\/jpeg/);
  assert.ok(encoded.includes(Buffer.from(bytes)));
  assert.ok(encoded.toString().endsWith("--test-boundary--\r\n"));
});

test("changed or missing retained photo fails before an upload body is produced", async () => {
  await assert.rejects(
    convertFormDataAsync(
      form(nativeSignoffPart(file, async () => new Uint8Array(1))),
    ),
    /changed/,
  );
  await assert.rejects(
    convertFormDataAsync(
      form(
        nativeSignoffPart(file, async () => {
          throw new Error("Missing local file");
        }),
      ),
    ),
    /Missing local file/,
  );
});

test("attachment limits reject invalid sizes and formats, allow the exact maximum", () => {
  for (const size of [0, -1, NaN, 1.5, MAX_SIGNOFF_FILE + 1])
    assert.throws(() => validateSignoffFile("image/jpeg", size));
  assert.throws(() => validateSignoffFile("image/heic", 20));
  validateSignoffFile("image/jpeg", MAX_SIGNOFF_FILE);
});
