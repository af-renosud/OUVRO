const assert = require("node:assert/strict");
const { Buffer } = require("node:buffer");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { describe, it } = require("node:test");
const braces = require("braces");
const forge = require("node-forge");
const proxyaddr = require("proxy-addr");
const { SourceMapConsumer, SourceNode } = require("source-map-js");

const root = path.dirname(require.resolve("../../package.json"));
const lock = JSON.parse(
  fs.readFileSync(path.join(root, "package-lock.json"), "utf8"),
);

// Check every locked instance, not only the hoisted copy. The newer glob,
// minimatch and Zod majors are intentional: older majors have no published fix.
// Their consumers and CommonJS interfaces are exercised below.
const floors = {
  "@babel/core": { 7: "7.29.6" },
  "@humanfs/node": { 0: "0.16.8" },
  "@xmldom/xmldom": { 0: "0.8.15" },
  ajv: { 6: "6.14.0" },
  "body-parser": { 1: "1.20.9" },
  compression: { 1: "1.8.2" },
  "cross-spawn": { 7: "7.1.2" },
  "brace-expansion": { 1: "1.1.21", 2: "2.1.7", 5: "5.0.12" },
  "decode-uri-component": { 0: "0.5.0" },
  "drizzle-orm": { 0: "0.45.2" },
  esbuild: { 0: "0.25.0" },
  flatted: { 3: "3.4.2" },
  glob: { 14: "14.0.6" },
  "js-yaml": { 4: "4.3.2" },
  minimatch: { 3: "3.1.4", 11: "11.0.10" },
  "node-forge": { 1: "1.4.4" },
  "path-to-regexp": { 0: "0.1.13" },
  picomatch: { 2: "2.3.2", 4: "4.0.4" },
  qs: { 6: "6.17.1" },
  "proxy-addr": { 2: "2.0.8" },
  "shell-quote": { 1: "1.9.0" },
  "source-map-js": { 1: "1.2.2" },
  terser: { 5: "5.51.4" },
  uuid: { 11: "11.1.1" },
  ws: { 7: "7.5.14", 8: "8.23.1" },
  yaml: { 2: "2.8.3" },
  zod: { 4: "4.6.7" },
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
      const installed = JSON.parse(
        fs.readFileSync(path.join(root, location, "package.json"), "utf8"),
      );
      assert.equal(installed.version, pkg.version, location);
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
    for (const name of ["braces"]) {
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

  it("uses the upstream node-forge fixes without an obsolete local patch", () => {
    const version = require("node-forge/package.json").version;
    assert.equal(version, lock.packages["node_modules/node-forge"].version);
    assert.ok(atLeast(version, floors["node-forge"][1]));
    assert.equal(
      fs
        .readdirSync(path.join(root, "patches"))
        .some((name) => name.startsWith("node-forge+")),
      false,
    );
  });
});

describe("upgraded validation and glob consumers", () => {
  it("rejects oversized constrained Zod arrays before validating their elements", async () => {
    const { z } = require("zod");
    let visits = 0;
    const schema = z.array(z.string().superRefine(() => visits++)).max(2);
    for (const parse of [
      () => schema.safeParse(Array(10000).fill("x")),
      () => schema.safeParseAsync(Array(10000).fill("x")),
    ]) {
      const result = await parse();
      assert.equal(result.success, false);
      assert.equal(result.error.issues.length, 1);
      assert.equal(result.error.issues[0].code, "too_big");
    }
    assert.equal(visits, 0);
    assert.deepEqual(schema.parse(["a", "b"]), ["a", "b"]);
    assert.equal(visits, 2);
  });

  it("keeps React Hooks' Zod error formatting compatible", () => {
    const { z } = require("zod/v4");
    const { fromZodError } = require("zod-validation-error/v4");
    const result = z.union([z.string(), z.number()]).safeParse(null);
    assert.match(fromZodError(result.error).message, /string|number/);
    assert.ok(require("eslint-plugin-react-hooks").rules);
  });

  it("bounds minimatch optimization without breaking normal matching", () => {
    const globRequire = require("node:module").createRequire(
      require.resolve("glob"),
    );
    const { Minimatch, minimatch } = globRequire("minimatch");
    const payload = Array.from(
      { length: 8 },
      (_, i) => `**/../x${i}/y${i}`,
    ).join("/");
    assert.throws(
      () =>
        new Minimatch(payload, { optimizationLevel: 2, braceExpandMax: 64 }),
      /too many patterns/,
    );
    assert.equal(minimatch("client/index.js", "**/*.{js,ts}"), true);
    assert.equal(minimatch("client/index.css", "**/*.{js,ts}"), false);
  });

  it("does no filesystem work for an already cancelled glob", async () => {
    const { glob, globStream } = require("glob");
    const controller = new AbortController();
    controller.abort(new Error("security-test-abort"));
    let reads = 0;
    const options = {
      cwd: root,
      signal: controller.signal,
      fs: {
        readdir(...args) {
          reads++;
          return fs.readdir(...args);
        },
        readdirSync(...args) {
          reads++;
          return fs.readdirSync(...args);
        },
      },
    };
    await assert.rejects(glob("**/*", options), /security-test-abort/);
    await assert.rejects(async () => {
      for await (const entry of globStream("**/*", options)) {
        assert.fail(`Cancelled glob yielded ${entry}`);
      }
    }, /security-test-abort/);
    assert.equal(reads, 0);
  });

  it("stops recursive filesystem work when an active glob is cancelled", async () => {
    const { glob, globStream } = require("glob");
    for (const stream of [false, true]) {
      const controller = new AbortController();
      let reads = 0;
      const options = {
        cwd: root,
        signal: controller.signal,
        fs: {
          readdir(directory, options, callback) {
            reads++;
            return fs.readdir(directory, options, (error, entries) => {
              controller.abort(new Error("active-security-test-abort"));
              callback(error, entries);
            });
          },
        },
      };
      await assert.rejects(async () => {
        if (stream) {
          for await (const entry of globStream("**/*", options)) {
            assert.fail(`Cancelled glob yielded ${entry}`);
          }
        } else {
          await glob("**/*", options);
        }
      }, /active-security-test-abort/);
      const readsAtRejection = reads;
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(readsAtRejection, 1);
      assert.equal(reads, readsAtRejection, "no traversal after cancellation");
    }
  });

  it("preserves glob's CommonJS interface used by Babel and rimraf", async () => {
    const glob = require("glob");
    assert.equal(glob.hasMagic("client/*.js"), true);
    assert.deepEqual(glob.sync("client/index.js", { cwd: root }), [
      "client/index.js",
    ]);
    assert.deepEqual(await glob.glob("client/index.js", { cwd: root }), [
      "client/index.js",
    ]);
    const babel = require("@babel/core");
    const output = babel.transformSync('import value from "@shared/schema";', {
      configFile: false,
      babelrc: false,
      plugins: [
        [
          "module-resolver",
          { root: ["./client/*"], alias: { "@shared": "./shared" } },
        ],
      ],
    });
    assert.match(output.code, /\.\/shared\/schema/);
    const { createRequire } = require("node:module");
    const authRequire = createRequire(require.resolve("google-auth-library"));
    const gaxiosRequire = createRequire(authRequire.resolve("gaxios"));
    const { rimraf } = gaxiosRequire("rimraf");
    const temp = fs.mkdtempSync(
      path.join(require("node:os").tmpdir(), "security-rimraf-"),
    );
    try {
      fs.writeFileSync(path.join(temp, "remove.txt"), "");
      assert.equal(
        await rimraf(path.join(temp, "*.txt"), { glob: true }),
        true,
      );
      assert.deepEqual(fs.readdirSync(temp), []);
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  });
});

describe("qs comma serialization regression", () => {
  it("handles objects with non-callable or absent toString safely", () => {
    const qs = require("qs");
    for (const encodeValuesOnly of [false, true]) {
      for (const data of [
        JSON.parse('{"a":[{"toString":"x"}]}'),
        qs.parse("a[0][toString]=x", { allowPrototypes: true }),
        qs.parse("a[][b]=c", { plainObjects: true }),
        { a: [[{ toString: "x" }]] },
      ]) {
        assert.doesNotThrow(() =>
          qs.stringify(data, { arrayFormat: "comma", encodeValuesOnly }),
        );
      }
    }
    assert.equal(
      qs.stringify({ a: ["x", "y"] }, { arrayFormat: "comma" }),
      "a=x%2Cy",
    );
  });
});

describe("body-parser compressed request regression", () => {
  it("survives trailing compressed bytes and still parses ordinary requests", () => {
    // Isolate uncaught decompressor errors so a regression cannot kill the test runner.
    const result = require("node:child_process").spawnSync(
      process.execPath,
      [
        "-e",
        `
      const assert = require("node:assert/strict");
      const http = require("node:http");
      const zlib = require("node:zlib");
      const express = require("express");
      const app = express();
      app.use(express.json());
      app.use(express.urlencoded({ extended: true }));
      app.post("/", (req, res) => res.json(req.body));
      app.use((error, req, res, next) => res.status(400).end());
      const server = app.listen(0, "127.0.0.1", async () => {
        const send = (body, headers) => new Promise((resolve, reject) => {
          const req = http.request({ host: "127.0.0.1", port: server.address().port,
            method: "POST", headers }, res => {
            let text = "";
            res.on("data", data => text += data);
            res.on("end", () => resolve({ status: res.statusCode, text }));
          });
          req.on("error", reject);
          req.end(body);
        });
        try {
          for (const [encoding, compress] of [["gzip", zlib.gzipSync], ["deflate", zlib.deflateSync]]) {
            const headers = { "content-type": "application/json", "content-encoding": encoding };
            const valid = await send(compress('{"ok":true}'), headers);
            assert.equal(valid.status, 200);
            assert.equal(JSON.parse(valid.text).ok, true);
            await send(Buffer.concat([compress('{"ok":true}'), Buffer.from("trailing garbage")]), headers);
            await new Promise(resolve => setTimeout(resolve, 30));
          }
          const form = await send("a[b]=value", { "content-type": "application/x-www-form-urlencoded" });
          assert.deepEqual(JSON.parse(form.text), { a: { b: "value" } });
        } finally {
          server.closeAllConnections();
          server.close();
        }
      });
    `,
      ],
      { cwd: root, encoding: "utf8", timeout: 10000 },
    );
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
  });
});

describe("node-forge TLS, HTTP and Ed25519 regressions", () => {
  const connection = (errors = []) =>
    forge.tls.createConnection({
      server: false,
      connected() {},
      tlsDataReady() {},
      dataReady() {},
      closed() {},
      error: (_connection, error) => errors.push(error),
    });

  it("ignores ServerHello before handshake and after close", () => {
    const hello = forge.util.hexToBytes("160301000402000000");
    const client = connection();
    assert.doesNotThrow(() => client.process(hello));
    client.handshake();
    client.process(forge.util.hexToBytes("15030100020100"));
    assert.doesNotThrow(() => client.process(hello));
    const closedClient = connection();
    closedClient.handshake();
    closedClient.close();
    assert.doesNotThrow(() => closedClient.process(hello));
  });

  it("rejects an unsupported ServerHello compression method via its error callback", () => {
    for (const compression of [1, 255]) {
      const errors = [];
      const client = connection(errors);
      client.handshake();
      const body = Buffer.concat([
        Buffer.from([3, 3]),
        Buffer.alloc(32),
        Buffer.from([0, 0, 47, compression]),
      ]);
      const handshake = Buffer.concat([
        Buffer.from([2, 0, 0, body.length]),
        body,
      ]);
      const record = Buffer.concat([
        Buffer.from([22, 3, 3, 0, handshake.length]),
        handshake,
      ]);
      assert.doesNotThrow(() => client.process(record.toString("binary")));
      assert.ok(
        errors.some((error) =>
          /Unsupported compression method/.test(error.message),
        ),
      );
    }
  });

  it("trims large HTTP headers and cookies without quadratic regular expressions", () => {
    require("node-forge/lib/http");
    const value = "a" + "\t ".repeat(40000) + "X";
    const response = forge.http.createResponse();
    assert.equal(
      response.readHeader(
        forge.util.createBuffer(
          "HTTP/1.1 200 OK\r\nX-A: " +
            value +
            "  \r\nSet-Cookie: name=value  \r\n\r\n",
        ),
      ),
      true,
    );
    assert.equal(response.getField("X-A"), value);
    assert.equal(response.getCookies()[0].value, "value");
  });

  it("rejects identity-key Ed25519 forgeries while accepting valid signatures", () => {
    const publicKey = Buffer.alloc(32);
    publicKey[0] = 1;
    const signature = Buffer.alloc(64);
    signature[0] = 1;
    assert.equal(
      forge.ed25519.verify({
        message: "admin=true",
        encoding: "utf8",
        publicKey,
        signature,
      }),
      false,
    );
    const keys = forge.ed25519.generateKeyPair();
    const message = Buffer.from("dependency-security-test");
    const valid = forge.ed25519.sign({ message, privateKey: keys.privateKey });
    assert.equal(
      forge.ed25519.verify({
        message,
        signature: valid,
        publicKey: keys.publicKey,
      }),
      true,
    );
  });
});

describe("proxy-addr IPv4 trust boundaries", () => {
  it("does not trust IPv4 clients through short or unmapped IPv6 subnets", () => {
    for (const subnet of ["::ffff:10.0.0.0/8", "::/1"]) {
      const trust = proxyaddr.compile(subnet);
      assert.equal(trust("203.0.113.1"), false);
      const request = {
        socket: { remoteAddress: "203.0.113.1" },
        headers: { "x-forwarded-for": "10.1.2.3" },
      };
      assert.equal(proxyaddr(request, trust), "203.0.113.1");
    }
  });

  it("preserves correctly configured IPv4 and mapped IPv6 trust ranges", () => {
    for (const subnet of ["10.0.0.0/8", "::ffff:10.0.0.0/104"]) {
      const trust = proxyaddr.compile(subnet);
      assert.equal(trust("10.1.2.3"), true);
      assert.equal(trust("203.0.113.1"), false);
      assert.equal(
        proxyaddr(
          {
            socket: { remoteAddress: "10.1.2.3" },
            headers: { "x-forwarded-for": "203.0.113.1" },
          },
          trust,
        ),
        "203.0.113.1",
      );
    }
  });
});

describe("source-map-js indexed section offsets", () => {
  const map = {
    version: 3,
    sources: ["input.js"],
    names: [],
    mappings: "AAAA",
    sourcesContent: ["x"],
  };
  const indexed = (line, column = 0, inner = map) => ({
    version: 3,
    sections: [{ offset: { line, column }, map: inner }],
  });

  it("rejects enormous, invalid, and cumulative nested offsets", () => {
    for (const line of [1e12, Infinity, NaN, -1, 0.5, "1"]) {
      assert.throws(
        () => new SourceMapConsumer(indexed(line)),
        /Section offset/,
      );
    }
    assert.throws(
      () => new SourceMapConsumer(indexed(0, Infinity)),
      /Section offset/,
    );
    assert.throws(
      () => new SourceMapConsumer(indexed(6000000, 0, indexed(6000000))),
      /Section offset/,
    );
  });

  it("still consumes ordinary indexed maps and reconstructs source nodes", () => {
    const consumer = new SourceMapConsumer(indexed(0));
    const mappings = [];
    consumer.eachMapping((mapping) => mappings.push(mapping));
    assert.equal(mappings[0].source, "input.js");
    assert.equal(mappings[0].originalLine, 1);
    assert.equal(
      SourceNode.fromStringWithSourceMap("x", consumer).toString(),
      "x",
    );
  });
});

describe("compression aborted responses", () => {
  it("releases native zlib resources when a client disconnects", async () => {
    const http = require("node:http");
    const zlib = require("node:zlib");
    const compression = require("compression");
    const descriptor = Object.getOwnPropertyDescriptor(zlib, "createGzip");
    let stream;
    let client;
    const middleware = compression({ threshold: 0 });
    const server = http.createServer((req, res) => {
      middleware(req, res, () => {
        res.setHeader("Content-Type", "text/plain");
        res.write("x".repeat(4096));
        res.flush();
        // Deliberately keep the response unfinished so disconnect is premature.
      });
    });
    Object.defineProperty(zlib, "createGzip", {
      ...descriptor,
      value: (...args) => {
        stream = descriptor.value(...args);
        return stream;
      },
    });
    try {
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      await new Promise((resolve, reject) => {
        client = http.get(
          {
            host: "127.0.0.1",
            port: server.address().port,
            headers: { "accept-encoding": "gzip" },
          },
          (res) => {
            assert.equal(res.headers["content-encoding"], "gzip");
            res.once("data", () => {
              res.destroy();
              client.destroy();
              resolve();
            });
          },
        );
        client.once("error", reject);
        client.setTimeout(2000, () => {
          client.destroy(new Error("Compressed response timed out"));
        });
      });
      const deadline = Date.now() + 2000;
      while (!stream?._closed && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.ok(stream, "response must create a gzip stream");
      assert.equal(stream.destroyed, true);
      assert.equal(stream._closed, true, "native zlib handle must be released");
    } finally {
      client?.destroy();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      Object.defineProperty(zlib, "createGzip", descriptor);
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
