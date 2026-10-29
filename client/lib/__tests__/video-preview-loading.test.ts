import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

// Native camera/player execution needs a physical device. These source guards
// prevent reintroducing the documented iOS synchronous-loading path.
const source = fs.readFileSync(
  path.resolve(__dirname, "../../screens/VideoCaptureScreen.tsx"),
  "utf8",
);
const ast = ts.createSourceFile(
  "VideoCaptureScreen.tsx",
  source,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
const calls: ts.CallExpression[] = [];
function visit(node: ts.Node) {
  if (ts.isCallExpression(node)) calls.push(node);
  ts.forEachChild(node, visit);
}
visit(ast);

function callsPlayerMethod(call: ts.CallExpression, method: string) {
  const expression = call.expression;
  return (
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === "player" &&
    expression.name.text === method
  );
}

test("video preview uses an empty stable player and asynchronous asset loading", () => {
  const constructors = calls.filter(
    (call) => call.expression.getText(ast) === "useVideoPlayer",
  );
  assert.equal(constructors.length, 1);
  assert.equal(constructors[0].arguments[0].kind, ts.SyntaxKind.NullKeyword);
  assert.ok(calls.some((call) => callsPlayerMethod(call, "replaceAsync")));
  assert.ok(!calls.some((call) => callsPlayerMethod(call, "replace")));
});

test("recording is locked until finalisation completes, including auto-stop", () => {
  assert.match(source, /!recordingBusyRef\.current/);
  assert.match(source, /finally\s*\{[\s\S]*?recordingBusyRef\.current = false/);
  assert.match(source, /finally\s*\{[\s\S]*?setIsRecording\(false\)/);
  assert.match(source, /setIsFinalizing\(true\)/);
  assert.equal((source.match(/disabled=\{isFinalizing\}/g) || []).length, 3);
  assert.match(source, /Finalising video…/);
  assert.match(source, /Loading preview…/);
});
