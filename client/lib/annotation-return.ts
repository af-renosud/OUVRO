import { CommonActions, type NavigationState } from "@react-navigation/routers";

export type AnnotationReturnContext = {
  returnScreen?:
    | "PhotoCapture"
    | "ObservationDetails"
    | "SnagDetails"
    | "PlanChange";
  returnRouteKey?: string;
  mediaIndex?: number;
  /** PlanChange keeps its draft in screen state; the screen re-checks this URI. */
  mediaSourceUri?: string;
  projectId: string;
};

/**
 * A replacement annotation must return to its exact, still-mounted caller.
 * merge alone creates a new screen in React Navigation 7; pop is essential.
 * Never turn broken replacement context into a standalone queue item.
 */
export function annotationReturnAction(
  state: NavigationState,
  annotationRouteKey: string,
  context: AnnotationReturnContext,
  uri: string,
) {
  const {
    returnScreen,
    returnRouteKey,
    mediaIndex,
    mediaSourceUri,
    projectId,
  } = context;
  if (
    returnScreen === undefined &&
    returnRouteKey === undefined &&
    mediaIndex === undefined
  ) {
    return null;
  }
  const current = state.routes[state.index];
  const caller = state.routes[state.index - 1];
  if (
    !returnScreen ||
    !returnRouteKey ||
    current?.key !== annotationRouteKey ||
    current.name !== "Annotation" ||
    caller?.key !== returnRouteKey ||
    caller.name !== returnScreen ||
    !projectId?.trim() ||
    (caller.params as { projectId?: string } | undefined)?.projectId !==
      projectId
  ) {
    throw new Error(
      "The original form is no longer available. Go back and reopen the photo from your form to annotate it.",
    );
  }
  if (returnScreen === "PlanChange") {
    if (!Number.isInteger(mediaIndex) || mediaIndex! < 0 || !mediaSourceUri) {
      throw new Error(
        "The original photo is no longer available. Go back and select the photo again.",
      );
    }
  } else if (returnScreen !== "PhotoCapture") {
    const items = (caller.params as { mediaItems?: { type: string }[] })
      .mediaItems;
    if (
      !Number.isInteger(mediaIndex) ||
      mediaIndex! < 0 ||
      !items ||
      items[mediaIndex!]?.type !== "photo"
    ) {
      throw new Error(
        "The original photo is no longer available. Go back and select the photo again.",
      );
    }
  }
  return {
    ...CommonActions.navigate({
      name: returnScreen,
      params:
        returnScreen === "PhotoCapture"
          ? { annotatedPhoto: uri }
          : returnScreen === "PlanChange"
            ? {
                annotatedMedia: {
                  index: mediaIndex!,
                  uri,
                  sourceUri: mediaSourceUri!,
                },
              }
            : { annotatedMedia: { index: mediaIndex!, uri } },
      merge: true,
      pop: true,
    }),
    source: annotationRouteKey,
    target: state.key,
  };
}
