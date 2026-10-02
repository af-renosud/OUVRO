export type ProjectRoomReference = {
  reference: string;
  name: string;
  floor: string;
  roomNumber: string;
};

/** Validate the upstream response before exposing anything to a project picker. */
export function parseProjectRooms(
  value: unknown,
  requestedProjectId: string,
): ProjectRoomReference[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid ARCHIDOC room response");
  }
  const body = value as { projectId?: unknown; rooms?: unknown };
  if (body.projectId !== requestedProjectId || !Array.isArray(body.rooms)) {
    throw new Error("Invalid ARCHIDOC room project");
  }
  const seen = new Set<string>();
  const rooms: ProjectRoomReference[] = [];
  for (const room of body.rooms) {
    if (
      !room ||
      typeof room !== "object" ||
      typeof room.reference !== "string" ||
      !room.reference.trim() ||
      typeof room.name !== "string" ||
      typeof room.floor !== "string" ||
      typeof room.roomNumber !== "string"
    ) {
      throw new Error("Invalid ARCHIDOC room item");
    }
    if (!seen.has(room.reference)) {
      seen.add(room.reference);
      rooms.push({
        reference: room.reference,
        name: room.name,
        floor: room.floor,
        roomNumber: room.roomNumber,
      });
    }
  }
  return rooms;
}
