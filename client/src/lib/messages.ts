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
/**
 * What came in live, for each home by itself, so a message never shows in another one, however late it comes. Kept
 * apart from the pages, because one that was asked for before a message can arrive after it.
 */
const liveKey = (home: string) => [...chatQuery.queryKey, "live", home];

/**
 * Both together, oldest first and each message once. While there are earlier ones to load, a live one from before
 * the loaded pages waits for them. Without any, it belongs at the top: two that were sent at once can be saved in
 * the other order.
 */
export function allMessages(chat: InfiniteData<Page> | undefined, live: Page = []): Page {
  const pages = chat?.pages ?? [];
  const loaded = [...pages].reverse().flat();
  const known = new Set(loaded.map(({ id }) => id));
  const hasEarlier = pages.length > 0 && chatQuery.getNextPageParam(pages.at(-1)!) !== undefined;
  const extra = live.filter(({ id, createdAt }) => !known.has(id) && (!hasEarlier || createdAt >= loaded[0].createdAt));
  return [...loaded, ...extra].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export function useMessages(home: string) {
  const chat = useInfiniteQuery(chatQuery);
  const { data: live } = useQuery<Page>({ queryKey: liveKey(home), queryFn: skipToken });
  return { chat, messages: useMemo(() => allMessages(chat.data, live), [chat.data, live]) };
}

/** Shows a message straight away, whether it was sent here or by someone else. */
export function addMessage(message: Page[number]) {
  queryClient.setQueryData<Page>(liveKey(message.householdId), (live = []) => [...live.filter(({ id }) => id !== message.id), message]);
}
