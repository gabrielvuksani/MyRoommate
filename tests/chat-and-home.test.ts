import { InfiniteQueryObserver, QueryObserver, type InfiniteData } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { behindKeyboard, heightLeft, isKeyboardOpen } from "../client/src/hooks/use-keyboard";
import { fetchHome, movedHome } from "../client/src/lib/home";
import { addMessage, allMessages, chatQuery } from "../client/src/lib/messages";
import { notice } from "../client/src/lib/notice";
import { ApiError, apiRequest, homeKey, queryClient } from "../client/src/lib/queryClient";
import { screen } from "../client/src/lib/screen";

// The server, with answers that can be held back. Each path has the next answers it gives.
let answers: Record<string, () => Promise<Response>>;
const asked: string[] = [];
beforeEach(() => {
  answers = {};
  asked.length = 0;
  queryClient.clear();
  notice.clear();
  screen.home = "oak";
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
  const message = (n: number) => ({ id: `m${String(n).padStart(3, "0")}`, householdId: "oak", content: `${n}`, createdAt: new Date(Date.UTC(2027, 0, 1, 0, n)).toISOString() }) as any;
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

  it("does not show old live ones above a gap, until the ones in between are there", async () => {
    addMessage(message(1));
    addMessage(message(100)); // saved a moment before 101, and not in the page yet
    answers["/api/messages"] = json([...range(50, 98), message(101)]); // a full page, so there are earlier ones
    answers["/api/messages?before=m050"] = json(range(2, 49)); // the last of them
    const { observer, close } = open();
    await vi.waitFor(() => expect(shown()).toEqual([...range(50, 98), message(100), message(101)].map(({ content }) => Number(content))));
    await observer.fetchNextPage();
    expect(shown().slice(0, 3)).toEqual([1, 2, 3]);
    close();
  });

  it("shows a live one in a short chat, also when it was saved before the first one there", async () => {
    // Two people send at once: the database gives the first the earlier time, and saves the second first.
    const page = later([message(2)]);
    answers["/api/messages"] = page.answer;
    const { close } = open();
    addMessage(message(1));
    expect(shown()).toEqual([1]);
    page.arrive();
    await vi.waitFor(() => expect(shown()).toEqual([1, 2]));
    close();
  });

  it("takes nothing from another home, however late it arrives", async () => {
    answers["/api/messages"] = json(range(1, 2));
    const { close } = open();
    await vi.waitFor(() => expect(shown()).toEqual([1, 2]));
    for (const home of ["elm", null, undefined]) {
      screen.home = home;
      addMessage(message(3));
    }
    expect(shown()).toEqual([1, 2]);
    close();
  });
});

describe("the home on the screen", () => {
  const sent: Record<string, string>[] = [];
  beforeEach(() => {
    sent.length = 0;
    const answer = fetch;
    vi.stubGlobal("fetch", (path: string, init: RequestInit = {}) => (sent.push(init.headers as Record<string, string>), answer(path)));
    answers["/api/chores"] = json({});
  });

  it("goes along with every change, also when there is none", async () => {
    for (const home of ["oak", null, undefined]) {
      screen.home = home;
      await apiRequest("POST", "/api/chores", { title: "Bins" });
      await apiRequest("POST", "/api/chores", new FormData());
    }
    expect(sent.map((headers) => headers["X-Home"])).toEqual(["oak", "oak", "none", "none", undefined, undefined]);
  });

  it("is looked up again when the server says that something has changed, and they hear why if it is another one", async () => {
    const reason = "Your household has changed since you opened this. Have a look and try again.";
    const home = new QueryObserver(queryClient, { queryKey: homeKey, queryFn: fetchHome });
    answers[homeKey[0]] = json({ id: "oak" });
    const close = home.subscribe(() => {});
    await vi.waitFor(() => expect(home.getCurrentResult().data).toEqual({ id: "oak" }));
    // A form that shows what went wrong itself, as most do.
    const save = async (status: number) => {
      asked.length = 0;
      answers["/api/chores"] = () => Promise.resolve(Response.json({ message: reason }, { status }));
      const options = { mutationFn: () => apiRequest("POST", "/api/chores", {}), meta: { inline: true } };
      await expect(queryClient.getMutationCache().build(queryClient, options).execute(undefined)).rejects.toThrow(ApiError);
      await new Promise((resolve) => setTimeout(resolve, 20));
      return asked.filter((path) => path === homeKey[0]).length;
    };
    expect([await save(400), notice.get()]).toEqual([0, null]);
    expect([await save(409), notice.get()]).toEqual([1, null]); // still the same home, and the form says it
    answers[homeKey[0]] = json({ id: "elm" });
    expect([await save(409), notice.get()]).toEqual([1, reason]); // the form is gone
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
    addMessage({ id: "old", householdId: "oak", createdAt: "2027-01-01T00:00:00Z" } as any);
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
  const phone = (size: { width?: number; page?: number; seen?: number; from?: number; scale?: number; field?: boolean; coarse?: boolean; screen?: [number, number] }) => {
    const { width = 390, page = 750, seen = page, from = 0, scale = 1, field = true, coarse = true, screen: [w, h] = [390, 844] } = size;
    vi.stubGlobal("window", { innerWidth: width, innerHeight: page, visualViewport: { height: seen, offsetTop: from, scale }, screen: { width: w, height: h }, matchMedia: () => ({ matches: coarse }) });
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
    expect(phone({ seen: 375, scale: 2 })).toBe(false); // zoomed in on the field
  });

  it("says how much height is left, and how much of the page is behind it", () => {
    const left = (size: Parameters<typeof phone>[0]) => (phone(size), [heightLeft(), behindKeyboard()]);
    expect(left({})).toEqual([750, 0]);
    expect(left({ page: 414 })).toEqual([414, 0]); // the page got smaller, so its bottom is above the keyboard
    expect(left({ seen: 414 })).toEqual([414, 336]);
    expect(left({ seen: 414, from: 100 })).toEqual([414, 236]); // the browser moved the view down by itself
    expect(left({ seen: 414, field: false })).toEqual([750, 0]);
    expect(left({ seen: 207, scale: 2 })).toEqual([414, 0]);
  });
});
