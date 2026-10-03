const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { describe, it } = require("node:test");
const braces = require("braces");
const forge = require("node-forge");

const root = path.dirname(require.resolve("../../package.json"));
const lock = JSON.parse(
  fs.readFileSync(path.join(root, "package-lock.json"), "utf8"),
);

// Check every locked instance, not only the hoisted copy. Stay within each
// supported API major rather than forcing old consumers onto a new API.
const floors = {
  "@babel/core": { 7: "7.29.6" },
  "@humanfs/node": { 0: "0.16.8" },
  "@xmldom/xmldom": { 0: "0.8.15" },
  ajv: { 6: "6.14.0" },
  "body-parser": { 1: "1.20.6" },
  "brace-expansion": { 1: "1.1.21", 2: "2.1.7", 5: "5.0.12" },
  "decode-uri-component": { 0: "0.5.0" },
  "drizzle-orm": { 0: "0.45.2" },
  esbuild: { 0: "0.25.0" },
  flatted: { 3: "3.4.2" },
  "js-yaml": { 4: "4.3.2" },
  minimatch: { 3: "3.1.4", 8: "8.0.6", 9: "9.0.7", 10: "10.2.4" },
  "path-to-regexp": { 0: "0.1.13" },
  picomatch: { 2: "2.3.2", 4: "4.0.4" },
  qs: { 6: "6.16.0" },
  "shell-quote": { 1: "1.9.0" },
  uuid: { 11: "11.1.1" },
  ws: { 7: "7.5.11", 8: "8.21.0" },
  yaml: { 2: "2.8.3" },
};

function atLeast(actual, minimum) {
  const a = actual.split(".").map(Number);
  const b = minimum.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return true;
}

describe("dependency security versions and installation", () => {
  it("has no old vulnerable locked copies of packages with published fixes", () => {
    for (const [location, pkg] of Object.entries(lock.packages)) {
      const name = location.split("node_modules/").at(-1);
      const supported = floors[name];
      if (!supported) continue;
      const minimum = supported[pkg.version.split(".")[0]];
      assert.ok(minimum, `Unverified API major: ${name}@${pkg.version}`);
      assert.ok(
        atLeast(pkg.version, minimum),
        `${location}: ${pkg.version} must be >= ${minimum}`,
      );
    }
  });

  it("replaces the retired esbuild loader with its maintained tsx successor", () => {
    for (const [location, pkg] of Object.entries(lock.packages)) {
      assert.ok(!location.endsWith("/@esbuild-kit/core-utils"), location);
      if (location.endsWith("/@esbuild-kit/esm-loader")) {
        assert.equal(pkg.name, "tsx");
      }
    }
  });

  it("applies security patches on installs, including production installs", () => {
    const pkg = require("../../package.json");
    assert.equal(pkg.scripts.postinstall, "patch-package --error-on-fail");
    assert.ok(pkg.dependencies["patch-package"]);
    for (const name of ["braces", "node-forge"]) {
      const copies = Object.keys(lock.packages).filter(
        (location) =>
          location === `node_modules/${name}` ||
          location.endsWith(`/node_modules/${name}`),
      );
      assert.deepEqual(copies, [`node_modules/${name}`]);
      const version = lock.packages[copies[0]].version;
      assert.ok(
        fs.existsSync(path.join(root, "patches", `${name}+${version}.patch`)),
      );
    }
  });
});

describe("braces uncontrolled recursion regression", () => {
  const deep = (open, close) => open.repeat(2000) + "a,b" + close.repeat(2000);
  const depthError = {
    name: "SyntaxError",
    message: /security depth limit/,
  };

  for (const [label, pattern] of [
    ["braces", deep("{", "}")],
    ["parentheses", deep("(", ")")],
    ["mixed nesting", deep("{(", ")}")],
    ["unclosed braces", "{".repeat(4000)],
  ]) {
    it(`rejects deeply nested ${label} before stack exhaustion`, () => {
      for (const fn of [braces, braces.parse, braces.compile, braces.expand]) {
        assert.throws(() => fn(pattern), depthError);
      }
      // Caller options must not be able to disable the security ceiling.
      assert.throws(
        () => braces(pattern, { maxLength: Infinity, maxDepth: Infinity }),
        depthError,
      );
    });
  }

  it("also guards callers supplying an AST directly", () => {
    for (const fn of [braces.compile, braces.expand, braces.stringify]) {
      let ast = { type: "text", value: "a" };
      for (let i = 0; i < 4000; i++) {
        const parent = { type: "brace", nodes: [ast] };
        ast.parent = parent;
        ast = parent;
      }
      const rootNode = { type: "root", nodes: [ast] };
      ast.parent = rootNode;
      assert.throws(() => fn(rootNode), depthError);
    }
  });

  it("preserves normal ranges, alternatives, escaped and quoted literals", () => {
    assert.deepEqual(braces.expand("x/{a,b}/{1..3}"), [
      "x/a/1",
      "x/a/2",
      "x/a/3",
      "x/b/1",
      "x/b/2",
      "x/b/3",
    ]);
    assert.deepEqual(braces("x/{a,b}/z"), ["x/(a|b)/z"]);
    assert.deepEqual(braces.expand("\\{a,b\\}"), ["{a,b}"]);
    assert.deepEqual(braces.expand('"{a,b}"'), ["{a,b}"]);
    const shallow = "{".repeat(20) + "a,b" + "}".repeat(20);
    assert.doesNotThrow(() => braces(shallow));
  });
});

describe("node-forge nested DigestAlgorithm regression", () => {
  // Ephemeral test-only keys, not application credentials.
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 1024,
    publicExponent: 3,
  });
  const key = forge.pki.publicKeyFromPem(
    publicKey.export({ type: "spki", format: "pem" }),
  );
  const digest = forge.md.sha256
    .create()
    .update("dependency-security-test")
    .digest()
    .bytes();
  const { asn1 } = forge;
  const sequence = (children) =>
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, children);
  const oid = () =>
    asn1.create(
      asn1.Class.UNIVERSAL,
      asn1.Type.OID,
      false,
      asn1.oidToDer(forge.oids.sha256).bytes(),
    );
  const nullParameter = () =>
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.NULL, false, "");
  const octet = (bytes) =>
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, bytes);

  function signDigestInfo(algorithm, outerExtras = []) {
    const info = asn1
      .toDer(sequence([sequence(algorithm), octet(digest), ...outerExtras]))
      .bytes();
    const data = Buffer.from(info, "binary");
    const padding = Buffer.alloc(128 - data.length - 3, 0xff);
    assert.ok(padding.length >= 8);
    const encoded = Buffer.concat([
      Buffer.from([0, 1]),
      padding,
      Buffer.from([0]),
      data,
    ]);
    return crypto
      .privateEncrypt(
        { key: privateKey, padding: crypto.constants.RSA_NO_PADDING },
        encoded,
      )
      .toString("binary");
  }

  it("verifies valid signatures with and without optional NULL parameters", () => {
    assert.equal(
      key.verify(digest, signDigestInfo([oid(), nullParameter()])),
      true,
    );
    assert.equal(key.verify(digest, signDigestInfo([oid()])), true);
    const signature = crypto.sign(
      "sha256",
      Buffer.from("dependency-security-test"),
      privateKey,
    );
    assert.equal(key.verify(digest, signature.toString("binary")), true);
  });

  for (const [label, algorithm] of [
    ["garbage after NULL", [oid(), nullParameter(), octet("garbage")]],
    ["garbage without NULL", [oid(), octet("garbage")]],
    ["a second NULL", [oid(), nullParameter(), nullParameter()]],
    [
      "a nested garbage sequence",
      [oid(), nullParameter(), sequence([octet("garbage")])],
    ],
  ]) {
    it(`rejects ${label} inside DigestAlgorithm`, () => {
      const signature = signDigestInfo(algorithm);
      assert.throws(() => key.verify(digest, signature), /DigestInfo value/);
    });
  }

  it("continues rejecting extra outer elements and wrong message digests", () => {
    assert.throws(
      () =>
        key.verify(
          digest,
          signDigestInfo([oid(), nullParameter()], [octet("garbage")]),
        ),
      /DigestInfo value/,
    );
    assert.equal(
      key.verify("wrong digest", signDigestInfo([oid(), nullParameter()])),
      false,
    );
  });
});
