import type { QueryClient } from "@tanstack/react-query";

export function invalidateRoomQueries(client: QueryClient, project?: string) {
  const queryKey = project
    ? ["archidoc-project-rooms", project]
    : ["archidoc-project-rooms"];
  void client.cancelQueries({ queryKey });
  // Removing an observed query makes useQuery create and fetch it again on
  // render. An authorization failure must not start another authorization read.
  // Active screens mask revoked data through onRoomAccessLoss and query errors.
  client.removeQueries({ queryKey, type: "inactive" });
}
