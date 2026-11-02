import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import { useIsFocused } from "@react-navigation/native";
import { signoffApi } from "@/lib/signoff-api";
import type { SignoffRecord } from "../../../shared/signoffs";
import { errorMessage } from "./SignoffUI";

/** Read-only polling. No uploads, reconciliation writes or sends on reconnect. */
export function useSignoffDetail(initial: SignoffRecord) {
  const [record, updateRecord] = useState(initial);
  const version = useRef(0);
  const setRecord = useCallback((next: SignoffRecord) => {
    version.current++;
    updateRecord(next);
  }, []);
  const [error, setError] = useState("");
  const [appState, setAppState] = useState<AppStateStatus>(
    AppState.currentState,
  );
  const [generation, setGeneration] = useState(0);
  const focused = useIsFocused();
  const refreshLock = useRef(false);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", setAppState);
    return () => subscription.remove();
  }, []);
  const projectId = initial.project_id;
  const id = initial.id;
  useEffect(() => {
    if (!focused || appState !== "active") return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const poll = async () => {
      if (refreshLock.current) {
        timer = setTimeout(() => void poll(), 5000);
        return;
      }
      refreshLock.current = true;
      const startedVersion = version.current;
      try {
        const next = await signoffApi.detail(projectId, id);
        if (!stopped && startedVersion === version.current) {
          updateRecord(next);
          setError("");
        }
        failures = 0;
      } catch (e) {
        failures++;
        if (!stopped) setError(errorMessage(e));
      } finally {
        refreshLock.current = false;
        if (!stopped)
          timer = setTimeout(
            () => void poll(),
            Math.min(5000 * 2 ** failures, 60000),
          );
      }
    };
    void poll();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [projectId, id, focused, appState, generation]);
  const refresh = useCallback(() => setGeneration((value) => value + 1), []);
  return { record, setRecord, error, refresh };
}
