import { InfiniteQueryObserver, QueryObserver, type InfiniteData } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isKeyboardOpen } from "../client/src/hooks/use-keyboard";
import { fetchHome, homeKey, movedHome } from "../client/src/lib/home";
import { addMessage, allMessages, chatQuery } from "../client/src/lib/messages";
import { queryClient } from "../client/src/lib/queryClient";

// The server, with answers that can be held back. Each path has the next answers it gives.
let answers: Record<string, () => Promise<Response>>;
const asked: string[] = [];
beforeEach(() => {
  answers = {};
  asked.length = 0;
  queryClient.clear();
  vi.stubGlobal("fetch", (path: string) => {
    asked.push(path);
    return answers[path]?.() ?? Promise.resolve(new Response("{}", { status: 404 }));
  });
});
afterEach(() => vi.unstubAllGlobals());
const json = (body: unknown) => () => Promise.resolve(Response.json(body));
function later(body: unknown) {
  let arrive = () => {};
  const answer = new Promise<Response>((resolve) => (arrive = () => resolve(Response.json(body))));
  return { answer: () => answer, arrive };
}

describe("the chat", () => {
  const message = (n: number) => ({ id: `m${String(n).padStart(3, "0")}`, content: `${n}`, createdAt: new Date(Date.UTC(2027, 0, 1, 0, n)).toISOString() }) as any;
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => message(from + i));
  const shown = () => allMessages(queryClient.getQueryData(chatQuery.queryKey), queryClient.getQueryData([...chatQuery.queryKey, "live"])).map(({ content }) => Number(content));
  const open = () => {
    const observer = new InfiniteQueryObserver<any, Error, InfiniteData<any>, any, string>(queryClient, chatQuery);
    return { observer, close: observer.subscribe(() => {}) };
  };

  it("keeps a live message when an answer from before it arrives later, also the very first one", async () => {
    const first = later(range(1, 3));
    answers["/api/messages"] = first.answer;
    const { observer, close } = open();
    addMessage(message(4)); // while the chat is still loading
    first.arrive();
    await vi.waitFor(() => expect(shown()).toEqual([1, 2, 3, 4]));

    const second = later(range(1, 4));
    answers["/api/messages"] = second.answer;
    const refreshing = observer.refetch();
    addMessage(message(5));
    addMessage(message(5)); // and once more, as the one who sent it gets it twice
    expect(shown()).toEqual([1, 2, 3, 4, 5]);
    second.arrive();
    await refreshing;
    expect(shown()).toEqual([1, 2, 3, 4, 5]);
    close();
  });

  it("keeps it while older pages are being fetched again, and each message once", async () => {
    answers["/api/messages"] = json(range(51, 100));
    answers["/api/messages?before=m051"] = json(range(1, 50));
    const { observer, close } = open();
    await vi.waitFor(() => expect(shown()).toHaveLength(50));
    await observer.fetchNextPage();
    const older = later(range(1, 50));
    answers["/api/messages?before=m051"] = older.answer;
    const refreshing = observer.refetch();
    await vi.waitFor(() => expect(asked.at(-1)).toBe("/api/messages?before=m051"));
    addMessage(message(101)); // the newest page has been read already
    older.arrive();
    await refreshing;
    expect(shown()).toEqual(range(1, 101).map(({ content }) => Number(content)));
    close();
  });

  it("does not show old live ones above a gap", async () => {
    addMessage(message(1));
    addMessage(message(60)); // saved a moment before 61, and not in the page yet
    answers["/api/messages"] = json([...range(50, 59), message(61)]);
    const { close } = open();
    await vi.waitFor(() => expect(shown()).toEqual([50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61]));
    close();
  });
});

describe("after moving", () => {
  const observe = (path: string) => {
    const observer = new QueryObserver<any, Error, any, any, string[]>(queryClient, { queryKey: [path] });
    return { data: () => observer.getOptimisticResult(queryClient.defaultQueryOptions({ queryKey: [path] })).data, close: observer.subscribe(() => {}) };
  };
  const live = async () => {
    answers["/api/user"] = json({ id: "ana" });
    answers[homeKey[0]] = json({ id: "oak", name: "Oak" });
    answers["/api/expenses"] = json([{ title: "Old bill" }]);
    await Promise.all([queryClient.fetchQuery({ queryKey: ["/api/user"] }), queryClient.fetchQuery({ queryKey: homeKey, queryFn: fetchHome }), queryClient.fetchQuery({ queryKey: ["/api/expenses"] })]);
    addMessage({ id: "old", createdAt: "2027-01-01T00:00:00Z" } as any);
  };

  it("nothing of the old home is left, however the change came about", async () => {
    await live();
    await queryClient.fetchQuery({ queryKey: homeKey, queryFn: fetchHome }); // the same home still, so nothing goes
    const bills = observe("/api/expenses");
    expect(bills.data()).toEqual([{ title: "Old bill" }]);

    answers["/api/expenses"] = () => new Promise(() => {}); // slow in the new home
    answers[homeKey[0]] = json({ id: "elm", name: "Elm" });
    await queryClient.fetchQuery({ queryKey: homeKey, queryFn: fetchHome });
    expect(bills.data()).toBeUndefined();
    expect(queryClient.getQueryCache().getAll().map(({ queryKey }) => queryKey[0]).filter((key) => key !== "/api/expenses").sort()).toEqual([homeKey[0], "/api/user"]);
    bills.close();
  });

  it("not even the name of the old home, when nothing can be loaded after the move", async () => {
    await live();
    const [home, bills] = [observe(homeKey[0]), observe("/api/expenses")];
    for (const path of Object.keys(answers)) answers[path] = () => Promise.reject(new Error("offline"));
    await movedHome();
    expect([home.data(), bills.data()]).toEqual([undefined, undefined]);
    expect(queryClient.getQueryData(["/api/user"])).toEqual({ id: "ana" });
    home.close();
    bills.close();
  });
});

describe("the keyboard of a phone", () => {
  // An iPhone 14, whose page is 844 high without the browser's own bars.
  const phone = (size: { width?: number; page?: number; seen?: number; field?: boolean; coarse?: boolean; screen?: [number, number] }) => {
    const { width = 390, page = 750, seen = page, field = true, coarse = true, screen: [w, h] = [390, 844] } = size;
    vi.stubGlobal("window", { innerWidth: width, innerHeight: page, visualViewport: { height: seen }, screen: { width: w, height: h }, matchMedia: () => ({ matches: coarse }) });
    vi.stubGlobal("document", { activeElement: { matches: () => field } });
    return isKeyboardOpen();
  };

  it("is noticed where the page gets smaller, and where only the part that shows does", () => {
    expect(phone({})).toBe(false);
    expect(phone({ page: 414 })).toBe(true); // the page itself
    expect(phone({ page: 750, seen: 414 })).toBe(true); // Safari, and Chrome from 108
    expect(phone({ page: 414, field: false })).toBe(false);
  });

  it("is not confused by turning the phone, by its own bars, or by a small window on a laptop", () => {
    for (const screen of [[390, 844], [844, 390]] as [number, number][]) {
      expect(phone({ width: 844, page: 300, screen })).toBe(false);
      expect(phone({ width: 844, page: 300, seen: 150, screen })).toBe(true);
    }
    expect(phone({ page: 640 })).toBe(false);
    expect(phone({ width: 500, page: 400, coarse: false, screen: [1440, 900] })).toBe(false);
  });
});
