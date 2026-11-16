import React from "react";
import { View } from "react-native";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ThemedText } from "@/components/ThemedText";
import { signoffApi, signoffStore } from "@/lib/signoff-api";
import { signoffStatus } from "../../../shared/signoffs";
import {
  Action,
  dateLabel,
  errorMessage,
  LoadingRows,
  Notice,
  Section,
} from "./SignoffUI";
import { signoffStyles as s } from "./styles";

export function SignoffHistory({
  projectId,
  revision,
  openLocal,
  openRemote,
  busy,
}: {
  projectId: string;
  revision: number;
  openLocal: (id: string) => void;
  openRemote: (id: number) => void;
  busy: boolean;
}) {
  const local = useQuery({
    queryKey: ["signoff-local", projectId, revision],
    queryFn: () => signoffStore.list(projectId),
    retry: false,
    staleTime: 0,
  });
  const remote = useInfiniteQuery({
    queryKey: ["signoff-history", projectId],
    queryFn: ({ pageParam }) => signoffApi.list(projectId, pageParam),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.next_before_id ?? undefined,
    retry: false,
  });
  const seen = new Set<number>();
  const records =
    remote.data?.pages
      .flatMap((p) => p.signoffs)
      .filter((record) => {
        if (seen.has(record.id)) return false;
        seen.add(record.id);
        return true;
      }) ?? [];
  return (
    <View style={{ gap: 18 }}>
      <Section title="On this device">
        <ThemedText style={s.small}>
          Local drafts and retained submission identities. These remain
          accessible when ARCHIDOC is unavailable.
        </ThemedText>
        {local.isLoading ? <LoadingRows /> : null}
        {local.isError ? (
          <>
            <Notice
              error
              title="Local storage could not be read"
              text={errorMessage(local.error)}
            />
            <Action
              secondary
              label="Retry local drafts"
              onPress={() => void local.refetch()}
            />
          </>
        ) : null}
        {local.data?.length === 0 ? (
          <Notice
            title="No saved local drafts yet"
            text="Start an instruction and use Save on device. It will not send anything."
          />
        ) : null}
        {local.data?.map((draft) => (
          <View key={draft.localId} style={{ gap: 7 }}>
            <Action
              secondary
              disabled={busy}
              label={draft.payload.title || "Untitled local draft"}
              onPress={() => openLocal(draft.localId)}
            />
            <ThemedText style={s.small}>
              {draft.remote
                ? signoffStatus(draft.remote)
                : draft.frozen
                  ? draft.attempted
                    ? "Frozen submission · check outcome before retrying"
                    : "Not submitted · preparation incomplete"
                  : "Local draft · not sent"}
              {"\n"}
              {dateLabel(draft.updatedAt)}
            </ThemedText>
          </View>
        ))}
      </Section>
      <Section title="ARCHIDOC history">
        <ThemedText style={s.small}>
          OUVRO-origin sign-offs for this project. Open a record for its current
          receipt status.
        </ThemedText>
        {remote.isLoading ? <LoadingRows /> : null}
        {remote.isError ? (
          <>
            <Notice
              error
              title="Remote history unavailable"
              text={errorMessage(remote.error)}
            />
            <Action
              secondary
              label="Retry remote history"
              onPress={() => void remote.refetch()}
            />
          </>
        ) : null}
        {!remote.isLoading && !remote.isError && !records.length ? (
          <Notice
            title="No remote sign-offs yet"
            text="Local drafts are not submissions. Nothing sends when a connection returns."
          />
        ) : null}
        {records.map((record) => (
          <View key={record.id} style={{ gap: 6 }}>
            <Action
              secondary
              disabled={busy}
              label={`Sign-off #${record.id} · view status`}
              onPress={() => openRemote(record.id)}
            />
            <ThemedText selectable style={s.small}>
              {record.request_key}
            </ThemedText>
          </View>
        ))}
        {remote.hasNextPage ? (
          <Action
            secondary
            disabled={remote.isFetchingNextPage || busy}
            label={
              remote.isFetchingNextPage
                ? "Loading older records…"
                : "Load older sign-offs"
            }
            onPress={() => void remote.fetchNextPage()}
          />
        ) : null}
        {!remote.isLoading ? (
          <Action
            secondary
            disabled={remote.isFetching}
            label="Refresh remote history"
            onPress={() => void remote.refetch()}
          />
        ) : null}
      </Section>
    </View>
  );
}
