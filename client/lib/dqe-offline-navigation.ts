import type { ProjectDQEResult } from "./project-dqe-cache";

/** Saved projects go straight to DQE; the asset hub needs online project data. */
export function savedDQERoute(entry: ProjectDQEResult) {
  if (!entry.project) throw new Error("No saved project");
  return {
    projectId: entry.project.id,
    projectName: entry.project.name,
  };
}

/** Authorization loss is latched by the cache, not inferred from the latest error. */
export function visibleDQEProject(
  data: ProjectDQEResult | undefined,
  denied: boolean,
  allowCache: boolean,
  webAuthorized: boolean,
) {
  return denied || (!allowCache && !webAuthorized) ? undefined : data?.project;
}
