import test from "node:test";
import assert from "node:assert/strict";
import type { FFFile } from "../shared/ff";
import { ffPrimaryImage } from "./ff-primary-image";

const file = (id: string, kind: FFFile["kind"], available = true): FFFile => ({
  id,
  kind,
  available,
  name: `${id}.jpg`,
  size: null,
});

test("main image wins independently of source order, then reference, then other usable images", () => {
  const other = file("colour", "colour_image");
  const reference = file("reference", "reference_image");
  const main = file("main", "main_image");
  assert.equal(ffPrimaryImage({ files: [other, reference, main] }), main);
  assert.equal(ffPrimaryImage({ files: [other, reference] }), reference);
  assert.equal(ffPrimaryImage({ files: [other] }), other);
});

test("unavailable preferred references fall back to usable article images", () => {
  const main = file("main", "main_image", false);
  const reference = file("reference", "reference_image");
  const finish = file("finish", "finish_image");
  assert.equal(ffPrimaryImage({ files: [finish, main, reference] }), reference);
  assert.equal(
    ffPrimaryImage({
      files: [main, { ...reference, available: false }, finish],
    }),
    finish,
  );
  const usableMain = file("main2", "main_image");
  assert.equal(ffPrimaryImage({ files: [main, usableMain] }), usableMain);
});

test("missing and attachment-only files have no primary, even if named like an image", () => {
  assert.equal(ffPrimaryImage({ files: null }), undefined);
  assert.equal(ffPrimaryImage({ files: [] }), undefined);
  assert.equal(
    ffPrimaryImage({ files: [file("photo", "attachment")] }),
    undefined,
  );
});

test("all unavailable preserves the preferred reference for an honest unavailable state", () => {
  const main = file("main", "main_image", false);
  const reference = file("reference", "reference_image", false);
  const finish = file("finish", "finish_image", false);
  assert.equal(ffPrimaryImage({ files: [finish, reference, main] }), main);
  assert.equal(ffPrimaryImage({ files: [finish, reference] }), reference);
  assert.equal(ffPrimaryImage({ files: [finish] }), finish);
});

test("never uses option images, attachments or accessUrl to select a primary; does not mutate", () => {
  const first = Object.freeze(file("first", "finish_image"));
  const second = Object.freeze(file("second", "colour_image"));
  const attachment = Object.freeze(file("main", "attachment"));
  const article = {
    files: [attachment, first, second],
    options: [{ files: [file("option-main", "main_image")] }],
  };
  const before = JSON.stringify(article);
  Object.freeze(article.files);
  assert.equal(ffPrimaryImage(article), first);
  assert.equal(JSON.stringify(article), before);
  assert.equal(ffPrimaryImage({ ...article, files: [] }), undefined);
  assert.equal(
    ffPrimaryImage({
      files: [
        {
          ...file("expired", "main_image", false),
          accessUrl: "https://expired.invalid",
        },
        second,
      ],
    }),
    second,
  );
});
