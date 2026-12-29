import { useInfiniteQuery, type InfiniteData } from "@tanstack/react-query";
import { MESSAGE_PAGE } from "@shared/rules";
import type { MessageDetails, Sent } from "@shared/schema";
import { apiRequest, queryClient } from "./queryClient";

type Page = Sent<MessageDetails>[];
const queryKey = ["/api/messages"];

/** The chat, newest page first. Asking for the next page brings older messages. */
export function useMessages() {
  return useInfiniteQuery({
    queryKey,
    queryFn: async ({ pageParam }): Promise<Page> =>
      (await apiRequest("GET", pageParam ? `/api/messages?before=${pageParam}` : "/api/messages")).json(),
    initialPageParam: "",
    getNextPageParam: (oldest: Page) => (oldest.length < MESSAGE_PAGE ? undefined : oldest[0].id),
  });
}

/** Shows a message straight away, whether it was sent here or by someone else. */
export function addMessage(message: Page[number]) {
  queryClient.setQueryData<InfiniteData<Page, string>>(queryKey, (chat) => {
    if (!chat || chat.pages[0].some(({ id }) => id === message.id)) return chat;
    const [newest, ...older] = chat.pages;
    return { ...chat, pages: [[...newest, message], ...older] };
  });
}
