import { focusManager, InfiniteQueryObserver, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coveredByKeyboard, heightLeft, isKeyboardOpen, topShown } from "../client/src/hooks/use-keyboard";
import { fetchHome, movedHome } from "../client/src/lib/home";
import { openLine } from "../client/src/lib/live";
import { addMessage, allMessages, chatQuery } from "../client/src/lib/messages";
import { notice } from "../client/src/lib/notice";
import { ApiError, apiRequest, homeKey, queryClient } from "../client/src/lib/queryClient";
import { screen } from "../client/src/lib/screen";
import { settle, until } from "./until";

// The server, with answers that can be held back. Each path has the next answers it gives.
let answers: Record<string, () => Promise<Response>>;
const asked: string[] = [];
beforeEach(() => {
  answers = {};
  asked.length = 0;
  vi.stubGlobal("location", { pathname: "/chores" });
  queryClient.clear();
  notice.clear();
  screen.home = "oak";
  vi.stubGlobal("fetch", (path: string) => {
    asked.push(path);
    return answers[path]?.() ?? Promise.resolve(new Response("{}", { status: 404 }));
  });
});
afterEach(() => vi.unstubAllGlobals());
/** An answer, about a home if it is about one. */
const json = (body: unknown, home?: string) => () => Promise.resolve(Response.json(body, home ? { headers: { "X-Home": home } } : {}));
function later(body: unknown, home?: string) {
  let arrive = () => {};
  const waiting = new Promise<void>((resolve) => (arrive = resolve));
  return { answer: () => waiting.then(json(body, home)), arrive };
}
const failing = () => Promise.resolve(Response.json({ message: "Something went wrong. Please try again." }, { status: 503 }));

describe("the chat", () => {
  const message = (n: number, householdId = "oak") => ({ id: `m${String(n).padStart(3, "0")}`, householdId, content: `${n}`, createdAt: new Date(Date.UTC(2027, 0, 1, 0, n)).toISOString() }) as any;
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => message(from + i));
  const shown = (home = "oak") => allMessages(queryClient.getQueryData(chatQuery.queryKey), queryClient.getQueryData([...chatQuery.queryKey, "live", home])).map(({ content }) => Number(content));
  const open = () => {
    const observer = new InfiniteQueryObserver(queryClient, chatQuery);
    return { observer, close: observer.subscribe(() => {}) };
  };

  it("keeps a live message when an answer from before it arrives later, also the very first one", async () => {
    const first = later(range(1, 3));
    answers["/api/messages"] = first.answer;
    const { observer, close } = open();
    addMessage(message(4)); // while the chat is still loading
    first.arrive();
    await until(() => expect(shown()).toEqual([1, 2, 3, 4]));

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
    await until(() => expect(shown()).toHaveLength(50));
    await observer.fetchNextPage();
    const older = later(range(1, 50));
    answers["/api/messages?before=m051"] = older.answer;
    const refreshing = observer.refetch();
    await until(() => expect(asked.at(-1)).toBe("/api/messages?before=m051"));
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
    await until(() => expect(shown()).toEqual([...range(50, 98), message(100), message(101)].map(({ content }) => Number(content))));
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
    await until(() => expect(shown()).toEqual([1, 2]));
    close();
  });

  it("never shows a live message from another home, whichever home is on the screen when it arrives", async () => {
    answers["/api/messages"] = json(range(1, 2));
    const { close } = open();
    await until(() => expect(shown()).toEqual([1, 2]));
    for (const home of ["oak", "elm", null, undefined]) {
      screen.home = home;
      addMessage(message(3, "elm"));
    }
    expect(shown()).toEqual([1, 2]);
    addMessage(message(4)); // sent just before the move, and its answer comes after it
    expect(shown("elm")).toEqual([1, 2, 3]);
    close();
  });
});

describe("after a move on another device, while the question about the home fails", () => {
  const home = homeKey[0];
  /** Oak is on the screen with its chores and its chat, and from now on the server talks about Elm. */
  const moved = async () => {
    answers[home] = json({ id: "oak" });
    answers["/api/chores"] = json(["Oak's bins"], "oak");
    answers["/api/messages"] = json([{ id: "a", content: "Oak only", createdAt: "2027-01-01T00:00:00Z" }], "oak");
    const observers = [
      new QueryObserver<any>(queryClient, { queryKey: homeKey, queryFn: fetchHome }),
      new QueryObserver<any>(queryClient, { queryKey: ["/api/chores"] }),
      new InfiniteQueryObserver(queryClient, chatQuery),
    ];
    const closes = observers.map((observer) => observer.subscribe(() => {}));
    await until(() => expect(observers.every((observer) => observer.getCurrentResult().isSuccess)).toBe(true));
    answers[home] = failing;
    answers["/api/chores"] = json([], "elm"); // nothing in it says whose it is
    answers["/api/messages"] = json([{ id: "b", content: "Elm only", createdAt: "2027-01-01T00:00:00Z" }], "elm");
    asked.length = 0;
    return { chores: observers[1], close: () => closes.forEach((close) => close()) };
  };
  const everything = () => JSON.stringify(queryClient.getQueryCache().getAll().map((query) => [query.queryKey, query.state.data]));
  const isOver = () => until(() => expect(queryClient.isFetching()).toBe(0));

  it("the old home stays as it was after a reconnect, on coming back to the window and with another try, and only the home is asked for again", async () => {
    const { chores, close } = await moved();
    const before = everything();
    queryClient.mount(); // which is what listens for the window
    const ways = {
      reconnect: () => queryClient.invalidateQueries(),
      window: () => (focusManager.setFocused(false), focusManager.setFocused(true)),
      "another try": () => chores.refetch(),
    };
    for (const [way, ask] of Object.entries(ways)) {
      asked.length = 0;
      void ask();
      await until(() => expect(asked).toContain("/api/chores"));
      await isOver();
      expect(everything(), way).toBe(before);
      expect(chores.getCurrentResult().isError, way).toBe(true);
      expect(asked.filter((path) => path === "/api/chores"), way).toHaveLength(1);
      expect(asked.lastIndexOf(home), way).toBeGreaterThan(asked.indexOf("/api/chores"));
    }
    queryClient.unmount();
    focusManager.setFocused(undefined);

    // Once it answers, nothing of the old home is left.
    answers[home] = json({ id: "elm" });
    await chores.refetch();
    expect(queryClient.getQueryData(homeKey)).toEqual({ id: "elm" });
    expect(everything()).not.toContain("Oak");
    close();
  });

  it("a page that opens says that it could not load, and shows nothing of the new home", async () => {
    answers[home] = json({ id: "oak" });
    const homeObserver = new QueryObserver<any>(queryClient, { queryKey: homeKey, queryFn: fetchHome });
    const close = homeObserver.subscribe(() => {});
    await isOver();
    answers[home] = failing;
    answers["/api/messages"] = json([{ id: "b", content: "Elm only", createdAt: "2027-01-01T00:00:00Z" }], "elm");
    const chat = new InfiniteQueryObserver(queryClient, chatQuery);
    const closeChat = chat.subscribe(() => {});
    for (const ask of [() => {}, () => chat.refetch()]) { // and again with "Try again"
      void ask();
      await isOver();
      const { data, error } = chat.getCurrentResult();
      expect([data, error?.message]).toEqual([undefined, "Your household may have changed, and that could not be checked. Please try again."]);
    }
    closeChat();
    close();
  });

  it("an answer that was asked for before the move and comes after it is dropped as well, also one that says there is no home", async () => {
    screen.home = "elm";
    for (const [about, body] of [["oak", ["Oak's bins"]], ["none", { message: "No household found" }]] as const) {
      const late = later(body, about);
      answers["/api/chores"] = late.answer;
      const asking = queryClient.fetchQuery({ queryKey: ["/api/chores"] });
      late.arrive();
      await expect(asking, about).rejects.toMatchObject({ status: 409 });
      expect(queryClient.getQueryData(["/api/chores"])).toBeUndefined();
    }
    answers["/api/chores"] = json(["Elm's bins"], "elm");
    expect(await queryClient.fetchQuery({ queryKey: ["/api/chores"] })).toEqual(["Elm's bins"]);
  });

  it("an answer about the home that was replaced by a newer question takes nothing away", async () => {
    const { close } = await moved();
    const before = everything();
    const first = later({ id: "elm" });
    answers[home] = first.answer;
    const asking = queryClient.refetchQueries({ queryKey: homeKey });
    answers[home] = failing;
    await queryClient.refetchQueries({ queryKey: homeKey });
    first.arrive();
    await asking;
    await settle(20);
    expect(everything()).toBe(before);
    close();
  });

  it("what someone changed did happen, so its answer counts although they have moved since", async () => {
    screen.home = "elm";
    answers["/api/messages"] = json({ id: "a" }, "oak");
    expect(await (await apiRequest("POST", "/api/messages", { content: "Hi" })).json()).toEqual({ id: "a" });
    expect(asked).toEqual(["/api/messages"]);
  });
});

describe("the live line", () => {
  class Socket {
    static OPEN = 1;
    static all: Socket[] = [];
    readyState = 1;
    sent: string[] = [];
    onmessage = (_event: { data: string }) => {};
    onclose = (_event: { code: number }) => {};
    constructor() {
      Socket.all.push(this);
    }
    says = (message: object) => this.readyState === 1 && this.onmessage({ data: JSON.stringify(message) });
    send = (data: string) => this.sent.push(data);
    close = (code = 1005) => {
      this.readyState = 3;
      this.onclose({ code });
    };
  }

  it("shows and says nothing while the server is at another home, and asks where they live at every try", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("window", { location: { protocol: "https:", host: "example.com" } });
    vi.stubGlobal("WebSocket", Socket);
    answers[homeKey[0]] = json({ id: "oak" });
    const home = new QueryObserver<any>(queryClient, { queryKey: homeKey, queryFn: fetchHome });
    const close = home.subscribe(() => {});
    await queryClient.refetchQueries({ queryKey: homeKey });
    answers[homeKey[0]] = failing;
    asked.length = 0;

    const [statuses, typists]: string[][] = [[], []];
    const line = openLine("oak", { status: (status) => statuses.push(status), typist: (id) => typists.push(id) });
    const talk = (socket: Socket, at: string) => {
      line.say("user_typing");
      socket.says({ type: "connection_confirmed", home: at });
      line.say("user_typing");
      socket.says({ type: "user_typing", userId: "olga" });
      socket.says({ type: "new_message", message: { id: "b", householdId: at, createdAt: "2027-01-01T00:00:00Z" } });
    };
    talk(Socket.all[0], "elm");
    expect([Socket.all[0].readyState, Socket.all[0].sent, typists, statuses]).toEqual([3, [], [], ["connecting", "offline"]]);
    expect(asked).toEqual([homeKey[0]]);

    vi.advanceTimersByTime(500);
    talk(Socket.all[1], "oak"); // they have moved back
    expect([Socket.all[1].readyState, Socket.all[1].sent, typists, statuses.at(-1)]).toEqual([1, ['{"type":"user_typing"}'], ["olga"], "connected"]);
    line.close();
    close();
    vi.useRealTimers();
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
    await until(() => expect(home.getCurrentResult().data).toEqual({ id: "oak" }));
    // A form that shows what went wrong itself, as most do.
    const save = async (status: number, [times, says]: [number, string | null]) => {
      asked.length = 0;
      answers["/api/chores"] = () => Promise.resolve(Response.json({ message: reason }, { status }));
      const options = { mutationFn: () => apiRequest("POST", "/api/chores", {}), meta: { inline: true } };
      await expect(queryClient.getMutationCache().build(queryClient, options).execute(undefined)).rejects.toThrow(ApiError);
      const now = () => [asked.filter((path) => path === homeKey[0]).length, notice.get()];
      await until(() => expect(now()).toEqual([times, says]));
      await settle(20); // and nothing more comes after it
      expect(now()).toEqual([times, says]);
    };
    await save(400, [0, null]);
    await save(409, [1, null]); // still the same home, and the form says it
    answers[homeKey[0]] = json({ id: "elm" });
    await save(409, [1, reason]); // the form is gone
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

  it("is noticed however low it is", () => {
    expect(phone({ page: 844, seen: 640 })).toBe(true);
    expect(phone({ page: 844, seen: 740 })).toBe(true);
    expect(phone({ page: 620 })).toBe(true);
  });

  it("is not confused by turning the phone, by its own bars, or by a small window on a laptop", () => {
    for (const screen of [[390, 844], [844, 390]] as [number, number][]) {
      expect(phone({ width: 844, page: 300, screen })).toBe(false);
      expect(phone({ width: 844, page: 300, seen: 150, screen })).toBe(true);
    }
    expect(phone({ page: 640 })).toBe(false);
    expect(phone({ width: 393, page: 659, screen: [393, 852] })).toBe(false); // an iPhone 15 with all of Safari's bars
    expect(phone({ width: 500, page: 400, coarse: false, screen: [1440, 900] })).toBe(false);
    expect(phone({ seen: 375, scale: 2 })).toBe(false); // zoomed in on the field
  });

  it("says how much of the page it covers, also after the browser moved the view", () => {
    const covered = (size: Parameters<typeof phone>[0]) => (phone(size), coveredByKeyboard());
    expect(covered({ seen: 414 })).toBe(336);
    expect(covered({ seen: 414, from: 100 })).toBe(336);
    expect(covered({ seen: 207, scale: 2 })).toBe(336);
    expect([covered({}), covered({ page: 414 }), covered({ seen: 414, field: false })]).toEqual([0, 0, 0]);
  });

  it("says how much height is left, and where it begins", () => {
    const left = (size: Parameters<typeof phone>[0]) => (phone(size), [heightLeft(), topShown()]);
    expect(left({})).toEqual([750, null]);
    expect(left({ page: 414 })).toEqual([414, 0]); // the page got smaller, so all of it shows
    expect(left({ seen: 414 })).toEqual([414, 0]);
    expect(left({ seen: 414, from: 100 })).toEqual([414, 100]); // the browser moved the view down by itself
    expect(left({ seen: 414, from: 336 })).toEqual([414, 336]); // all the way
    expect(left({ seen: 414, field: false })).toEqual([750, null]);
    expect(left({ seen: 207, scale: 2 })).toEqual([414, null]);
  });
});

describe("the note at the top", () => {
  const goTo = (pathname: string) => (vi.stubGlobal("location", { pathname }), notice.pageChanged(), notice.get());

  it("goes with the page it was for, and does not come back", () => {
    notice.show("That did not work.");
    expect(goTo("/chores")).toBe("That did not work.");
    expect([goTo("/expenses"), goTo("/chores")]).toEqual([null, null]);
  });

  it("stays when it was said for the page they are just coming to", () => {
    vi.stubGlobal("location", { pathname: "/onboarding" });
    notice.show("The photo could not be saved.");
    expect(goTo("/onboarding")).toBe("The photo could not be saved.");
  });

  const change = (answer: Promise<unknown>) => queryClient.getMutationCache().build(queryClient, { mutationFn: () => answer }).execute(undefined);

  it("says that a change failed, also after the clock was turned back", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    notice.personChanged();
    vi.setSystemTime(Date.now() - 3_600_000);
    await expect(change(Promise.reject(new ApiError(500, "That did not work.")))).rejects.toThrow(ApiError);
    vi.useRealTimers();
    expect(notice.get()).toBe("That did not work.");
  });

  it("says nothing about a change of the person before, and stays when that one works", async () => {
    let [work, fail] = [() => {}, () => {}];
    const theirs = [change(new Promise<void>((done) => (work = done))), change(new Promise((_, no) => (fail = () => no(new ApiError(500, "That did not work.")))))];
    await settle(5);
    notice.personChanged();
    notice.show("The photo could not be saved.");
    work();
    fail();
    expect((await Promise.allSettled(theirs)).map(({ status }) => status)).toEqual(["fulfilled", "rejected"]);
    expect(notice.get()).toBe("The photo could not be saved.");
  });
});
