import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  CommonActions,
  StackActions,
  StackRouter,
} from "@react-navigation/routers";
import {
  annotationReturnAction,
  type AnnotationReturnContext,
} from "../annotation-return";

const router = StackRouter({});
const options = {
  routeNames: [
    "Main",
    "PhotoCapture",
    "ObservationDetails",
    "SnagDetails",
    "PlanChange",
    "Annotation",
  ],
  routeParamList: {},
  routeGetIdList: {},
};
const mediaItems = [
  { type: "photo", uri: "file:first.jpg" },
  { type: "photo", uri: "file:second.jpg" },
  { type: "audio", uri: "file:voice.m4a", duration: 20 },
];
function setup(name: NonNullable<AnnotationReturnContext["returnScreen"]>) {
  let state = router.getInitialState(options);
  state = router.getStateForAction(
    state,
    StackActions.push(name, {
      projectId: "original-project",
      projectName: "Original",
      mediaItems,
    }),
    options,
  )!;
  const caller = state.routes[state.index];
  state = router.getStateForAction(
    state,
    StackActions.push("Annotation"),
    options,
  )!;
  const context: AnnotationReturnContext = {
    returnScreen: name,
    returnRouteKey: caller.key,
    projectId: "original-project",
    ...(name === "PhotoCapture" ? {} : { mediaIndex: 1 }),
  };
  return { state, caller, context };
}

for (const name of [
  "PhotoCapture",
  "ObservationDetails",
  "SnagDetails",
] as const) {
  test(`${name}: preserves original instance and params through repeated edits`, () => {
    let { state, caller, context } = setup(name);
    for (let edit = 0; edit < 3; edit++) {
      const action = annotationReturnAction(
        state,
        state.routes[state.index].key,
        context,
        `file:edit${edit}.jpg`,
      )!;
      assert.equal(action.target, state.key);
      state = router.getStateForAction(state, action, options)!;
      assert.equal(state.routes.length, 2);
      assert.equal(state.routes[state.index].key, caller.key);
      const params = state.routes[state.index].params as Record<string, any>;
      assert.equal(params.projectId, "original-project");
      assert.equal(params.projectName, "Original");
      assert.equal(params.mediaItems, mediaItems);
      if (name === "PhotoCapture")
        assert.equal(params.annotatedPhoto, `file:edit${edit}.jpg`);
      else
        assert.deepEqual(params.annotatedMedia, {
          index: 1,
          uri: `file:edit${edit}.jpg`,
        });
      state = router.getStateForAction(
        state,
        StackActions.push("Annotation"),
        options,
      )!;
    }
  });
}

test("demonstrates the previous merge-only action creates a new empty form", () => {
  const { state, caller } = setup("ObservationDetails");
  const broken = router.getStateForAction(
    state,
    CommonActions.navigate({
      name: "ObservationDetails",
      params: { annotatedMedia: { index: 1, uri: "file:new.jpg" } },
      merge: true,
    }),
    options,
  )!;
  assert.equal(broken.routes.length, 4);
  assert.notEqual(broken.routes[3].key, caller.key);
  assert.equal((broken.routes[3].params as any).projectId, undefined);
});

for (const patch of [
  { returnRouteKey: undefined },
  { returnRouteKey: "removed-route" },
  { returnScreen: undefined },
  { projectId: "different-locked-project" },
  { projectId: "" },
  { mediaIndex: undefined },
  { mediaIndex: -1 },
  { mediaIndex: 0.5 },
  { mediaIndex: 5 },
  { mediaIndex: 2 },
] as Partial<AnnotationReturnContext>[]) {
  test(`rejects stale context ${JSON.stringify(patch)} without queue fallback`, () => {
    const { state, context } = setup("SnagDetails");
    assert.throws(
      () =>
        annotationReturnAction(
          state,
          state.routes[state.index].key,
          { ...context, ...patch },
          "file:new.jpg",
        ),
      /Go back/,
    );
    assert.equal(state.routes.length, 3);
  });
}

test("rejects a different same-name caller and a stale annotation operation", () => {
  const { state, context } = setup("ObservationDetails");
  const duplicate = router.getStateForAction(
    state,
    StackActions.push("ObservationDetails", {
      projectId: context.projectId,
      mediaItems,
    }),
    options,
  )!;
  const next = router.getStateForAction(
    duplicate,
    StackActions.push("Annotation"),
    options,
  )!;
  assert.throws(
    () =>
      annotationReturnAction(next, next.routes[next.index].key, context, "new"),
    /Go back/,
  );
  assert.throws(
    () => annotationReturnAction(state, "old-annotation", context, "new"),
    /Go back/,
  );
});

test("standalone annotations alone take the existing offline queue path", () => {
  const { state } = setup("PhotoCapture");
  assert.equal(
    annotationReturnAction(
      state,
      state.routes[state.index].key,
      { projectId: "original-project" },
      "file:new.jpg",
    ),
    null,
  );
  const source = readFileSync("client/screens/AnnotationScreen.tsx", "utf8");
  assert.match(
    source,
    /if \(returnAction\) \{\s*navigation.dispatch\(returnAction\);\s*return;\s*\}\s*await addAnnotation\(/,
  );
});

test("all callers supply route identity and observation never consults locked project", () => {
  for (const screen of ["PhotoCapture", "ObservationDetails", "SnagDetails"]) {
    const source = readFileSync(`client/screens/${screen}Screen.tsx`, "utf8");
    assert.match(source, /returnRouteKey: route.key/);
  }
  assert.doesNotMatch(
    readFileSync("client/screens/ObservationDetailsScreen.tsx", "utf8"),
    /useProjectLock|lockedProject/,
  );
});

function setupPlanChange() {
  let state = router.getInitialState(options);
  state = router.getStateForAction(
    state,
    StackActions.push("PlanChange", {
      projectId: "original-project",
      projectName: "Original",
    }),
    options,
  )!;
  const caller = state.routes[state.index];
  state = router.getStateForAction(
    state,
    StackActions.push("Annotation"),
    options,
  )!;
  const context: AnnotationReturnContext = {
    returnScreen: "PlanChange",
    returnRouteKey: caller.key,
    projectId: "original-project",
    mediaIndex: 2,
    mediaSourceUri: "file:draft.jpg",
  };
  return { state, caller, context };
}

test("PlanChange: returns the annotated photo to the same draft with its source URI", () => {
  let { state, caller, context } = setupPlanChange();
  const action = annotationReturnAction(
    state,
    state.routes[state.index].key,
    context,
    "file:annotated.jpg",
  )!;
  state = router.getStateForAction(state, action, options)!;
  assert.equal(state.routes.length, 2);
  assert.equal(state.routes[state.index].key, caller.key);
  const params = state.routes[state.index].params as Record<string, any>;
  assert.equal(params.projectId, "original-project");
  assert.deepEqual(params.annotatedMedia, {
    index: 2,
    uri: "file:annotated.jpg",
    sourceUri: "file:draft.jpg",
  });
});

for (const patch of [
  { mediaIndex: undefined },
  { mediaIndex: -1 },
  { mediaSourceUri: undefined },
  { projectId: "other-project" },
  { returnRouteKey: "gone" },
] as Partial<AnnotationReturnContext>[]) {
  test(`PlanChange: rejects stale context ${JSON.stringify(patch)}`, () => {
    const { state, context } = setupPlanChange();
    assert.throws(
      () =>
        annotationReturnAction(
          state,
          state.routes[state.index].key,
          { ...context, ...patch },
          "file:new.jpg",
        ),
      /Go back/,
    );
  });
}
