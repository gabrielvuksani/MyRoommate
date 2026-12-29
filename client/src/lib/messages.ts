import { useMemo } from "react";
import { skipToken, useInfiniteQuery, useQuery, type InfiniteData } from "@tanstack/react-query";
import { MESSAGE_PAGE } from "@shared/rules";
import type { MessageDetails, Sent } from "@shared/schema";
import { apiRequest, queryClient } from "./queryClient";

type Page = Sent<MessageDetails>[];

/** What the server has, newest page first. Asking for the next page brings older messages. */
export const chatQuery = {
  queryKey: ["/api/messages"],
  queryFn: async ({ pageParam }: { pageParam: string }): Promise<Page> =>
    (await apiRequest("GET", pageParam ? `/api/messages?before=${pageParam}` : "/api/messages")).json(),
  initialPageParam: "",
  getNextPageParam: (oldest: Page) => (oldest.length < MESSAGE_PAGE ? undefined : oldest[0].id),
};
/** What came in live. Kept apart, because a page that was asked for before a message can arrive after it. */
const liveKey = [...chatQuery.queryKey, "live"];

/** Both together, oldest first and each message once. Live ones from before the loaded pages wait for "earlier messages". */
export function allMessages(chat: InfiniteData<Page> | undefined, live: Page = []): Page {
  const loaded = [...(chat?.pages ?? [])].reverse().flat();
  const known = new Set(loaded.map(({ id }) => id));
  const extra = live.filter(({ id, createdAt }) => !known.has(id) && (loaded.length === 0 || createdAt >= loaded[0].createdAt));
  return [...loaded, ...extra].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export function useMessages() {
  const chat = useInfiniteQuery(chatQuery);
  const { data: live } = useQuery<Page>({ queryKey: liveKey, queryFn: skipToken });
  return { chat, messages: useMemo(() => allMessages(chat.data, live), [chat.data, live]) };
}

/** Shows a message straight away, whether it was sent here or by someone else. */
export function addMessage(message: Page[number]) {
  queryClient.setQueryData<Page>(liveKey, (live = []) => [...live.filter(({ id }) => id !== message.id), message]);
}
