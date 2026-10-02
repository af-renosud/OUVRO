/**
 * Guards against queue items being created without a valid project.
 *
 * ARCHIDOC rejects any intake without a projectId, so an item enqueued
 * without one can never sync. These helpers enforce the invariant at
 * enqueue time and let the Queue screen detect/repair legacy items.
 */

export class MissingProjectError extends Error {
  constructor(context: string) {
    super(
      `Aucun projet sélectionné — impossible d'enregistrer (${context}). ` +
        "Sélectionnez un projet puis réessayez.",
    );
    this.name = "MissingProjectError";
  }
}

/** True when a projectId is missing, empty, or not a string. */
export function isMissingProjectId(projectId: unknown): boolean {
  return typeof projectId !== "string" || projectId.trim().length === 0;
}

/**
 * Validates a projectId at enqueue time. Returns the trimmed id or throws
 * a user-facing MissingProjectError. Call this BEFORE copying media into
 * durable storage so nothing is persisted for an invalid item.
 */
export function requireProjectId(projectId: unknown, context: string): string {
  if (isMissingProjectId(projectId)) {
    throw new MissingProjectError(context);
  }
  return (projectId as string).trim();
}

export interface ProjectAssignment {
  projectId: string;
  projectName: string;
}

/**
 * Pure repair transform applied to a stored queue item when the user
 * assigns a project. Resets sync bookkeeping so the item retries cleanly.
 */
export function applyProjectAssignment<
  T extends {
    projectId: string;
    projectName: string;
    archidocProjectId?: string;
    syncState: string;
    retryCount: number;
    lastSyncError?: string;
    modifiedAt?: string;
  },
>(item: T, assignment: ProjectAssignment, now: string): T {
  const projectId = requireProjectId(
    assignment.projectId,
    "assignation projet",
  );
  item.projectId = projectId;
  if ("archidocProjectId" in item && item.archidocProjectId !== undefined) {
    item.archidocProjectId = projectId;
  }
  item.projectName = assignment.projectName || item.projectName;
  if (item.syncState !== "complete") {
    item.syncState = "pending";
    item.retryCount = 0;
    item.lastSyncError = undefined;
  }
  item.modifiedAt = now;
  return item;
}
