import { MutationCache, QueryClient, type QueryFunction } from "@tanstack/react-query";
import { HOME_HEADER, NO_HOME } from "@shared/rules";
import { notice } from "./notice";
import { screen } from "./screen";

/** What went wrong, in words for the screen. Status 0 means no answer at all. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** The home on the screen as the server writes it. Undefined while nobody knows. */
const homeOnScreen = () => (screen.home === null ? NO_HOME : screen.home);

/**
 * Every answer comes through here. One that says it is about another home than the one on the screen is dropped,
 * and the only thing asked again is where they live. Until that is known, nothing on the screen changes. What a
 * change says is not dropped: the server held it to its home already, so it did happen.
 */
async function send(url: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError(0, "Could not reach the server. Check your connection and try again.");
  }
  const [home, isReading] = [res.headers.get(HOME_HEADER), (init.method ?? "GET") === "GET"];
  if (isReading && home !== null && home !== homeOnScreen()) {
    await askHome();
    throw new ApiError(409, "Your household may have changed, and that could not be checked. Please try again.");
  }
  if (res.ok) return res;
  const body = await res.json().catch(() => null);
  throw new ApiError(res.status, body?.message ?? "Something went wrong. Please try again.");
}

/**
 * Sends JSON, or a FormData as it is. Throws an ApiError unless it worked. It says which home is on the screen,
 * so the server never changes anything in another one.
 */
export function apiRequest(method: string, url: string, data?: unknown): Promise<Response> {
  const home = homeOnScreen();
  const headers: Record<string, string> = home === undefined ? {} : { [HOME_HEADER]: home };
  if (data === undefined || data instanceof FormData) return send(url, { method, headers, body: data });
  return send(url, { method, headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(data) });
}

const fetchJson: QueryFunction<any> = async ({ queryKey }) => (await send(queryKey[0] as string)).json();

/** For questions where one status means "there is none". Every other failure stays a failure. */
export const nullOn = (status: number): QueryFunction<any> => async (context) => {
  try {
    return await fetchJson(context);
  } catch (error) {
    if (error instanceof ApiError && error.status === status) return null;
    throw error;
  }
};

export const homeKey = ["/api/households/current"];

let asking: Promise<void> | undefined;
/** Asks where they live now, once for everything that finds out at the same time. Over when there is an answer, or none. */
export const askHome = (): Promise<void> =>
  (asking ??= queryClient.refetchQueries({ queryKey: homeKey }).finally(() => (asking = undefined)));

/** Something on the screen is not true any more, so all of it is looked up again. */
async function catchUp(reason: string, isTheirs: () => boolean) {
  const before = screen.home;
  await queryClient.invalidateQueries();
  // They live somewhere else now. The pages started afresh, so whoever asked is not there to say why.
  const home = queryClient.getQueryData<{ id: string } | null>(homeKey);
  if ((home?.id ?? null) !== before && isTheirs()) notice.show(reason);
}

/** Who was there when each change began. */
const begunBy = new WeakMap<object, number>();
const isTheirs = (mutation: object) => begunBy.get(mutation) === notice.person();

export const queryClient = new QueryClient({
  // A save that fails always says so, to whoever began it. Forms that show the message themselves set meta.inline.
  mutationCache: new MutationCache({
    onMutate: (_variables, mutation) => void begunBy.set(mutation, notice.person()),
    onError: (error, _variables, _result, mutation) => {
      const { meta } = mutation;
      if (!isTheirs(mutation)) return;
      if (!meta?.inline) notice.show(meta?.about ? `${meta.about} ${error.message}` : error.message);
      if (error instanceof ApiError && error.status === 409) void catchUp(error.message, () => isTheirs(mutation));
    },
    onSuccess: (_data, _variables, _result, mutation) => void (isTheirs(mutation) && notice.clear()),
  }),
  defaultOptions: {
    queries: {
      queryFn: fetchJson,
      retry: false,
      // Fail when offline, so the screen can say so instead of waiting for ever.
      networkMode: "always",
      refetchOnWindowFocus: "always",
      refetchOnReconnect: "always",
    },
    mutations: { networkMode: "always" },
  },
});
