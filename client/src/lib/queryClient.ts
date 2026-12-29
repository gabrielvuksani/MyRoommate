import { MutationCache, QueryClient, type QueryFunction } from "@tanstack/react-query";
import { notice } from "./notice";

/** What went wrong, in words for the screen. Status 0 means no answer at all. */
export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function send(url: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new ApiError(0, "Could not reach the server. Check your connection and try again.");
  }
  if (res.ok) return res;
  const body = await res.json().catch(() => null);
  throw new ApiError(res.status, body?.message ?? "Something went wrong. Please try again.");
}

/** Sends JSON, or a FormData as it is. Throws an ApiError unless it worked. */
export function apiRequest(method: string, url: string, data?: unknown): Promise<Response> {
  if (data === undefined || data instanceof FormData) return send(url, { method, body: data });
  return send(url, { method, body: JSON.stringify(data), headers: { "Content-Type": "application/json" } });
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

export const queryClient = new QueryClient({
  // A save that fails always says so. Forms that show the message themselves set meta.inline.
  mutationCache: new MutationCache({
    onError: (error, _variables, _result, mutation) => {
      if (!mutation.meta?.inline) notice.show(error.message);
    },
    onSuccess: () => notice.clear(),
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
