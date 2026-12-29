import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Changed, LiveMessage } from "@shared/live";
import type { Sent } from "@shared/schema";
import { useAuth } from "@/hooks/use-auth";
import { useHousehold } from "@/hooks/use-household";
import { addMessage } from "./messages";
import { queryClient } from "./queryClient";

interface Live {
  status: "connecting" | "connected" | "offline";
  /** Names of the people typing in the chat right now. */
  typing: string[];
  sayTyping: (typing: boolean) => void;
}

const MAX_WAIT = 30_000;
/** The server closes with this when someone has signed out or no longer lives there. */
const CHECK_AGAIN = 4001;

const LiveContext = createContext<Live | null>(null);

/** What to fetch again when something changes. Names and roles appear everywhere, so members refresh it all. */
const refreshes: Record<Changed, string[] | "everything"> = {
  bills: ["/api/expenses", "/api/balance", "/api/user/debts"],
  chores: ["/api/chores"],
  events: ["/api/calendar"],
  members: "everything",
};

export function refresh(what: Changed) {
  const paths = refreshes[what];
  if (paths === "everything") void queryClient.invalidateQueries();
  else paths.forEach((path) => void queryClient.invalidateQueries({ queryKey: [path] }));
}

/** The app's one live connection. The server knows who you are from your sign-in. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const userId = useAuth().user?.id;
  const householdId = useHousehold().data?.id;
  const [status, setStatus] = useState<Live["status"]>("connecting");
  const [typing, setTyping] = useState<Record<string, string>>({});
  const socket = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!userId || !householdId) return;

    let stopped = false;
    let attempts = 0;
    let retry: ReturnType<typeof setTimeout>;
    const typingEnds = new Map<string, ReturnType<typeof setTimeout>>();

    const setTypist = (id: string, name: string | null) => {
      clearTimeout(typingEnds.get(id));
      setTyping(({ [id]: _, ...others }) => (name ? { ...others, [id]: name } : others));
      if (name) typingEnds.set(id, setTimeout(() => setTypist(id, null), 3000));
    };

    const receive = (message: Sent<LiveMessage>) => {
      switch (message.type) {
        case "connection_confirmed":
          // Anything may have changed while there was no connection.
          if (attempts > 0) void queryClient.invalidateQueries();
          attempts = 0;
          return setStatus("connected");
        case "changed":
          return refresh(message.what);
        case "new_message":
          return addMessage(message.message);
        case "user_typing":
          return setTypist(message.userId, message.userName);
        case "user_stopped_typing":
          return setTypist(message.userId, null);
      }
    };

    const connect = () => {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      socket.current = ws;
      ws.onmessage = (event) => receive(JSON.parse(event.data));
      ws.onclose = (event) => {
        if (stopped) return;
        setStatus("offline");
        if (event.code === CHECK_AGAIN) void queryClient.invalidateQueries();
        retry = setTimeout(connect, Math.min(500 * 1.5 ** attempts++, MAX_WAIT));
      };
    };
    setStatus("connecting");
    connect();

    return () => {
      stopped = true;
      clearTimeout(retry);
      typingEnds.forEach(clearTimeout);
      setTyping({});
      socket.current?.close();
    };
  }, [userId, householdId]);

  const sayTyping = (isTyping: boolean) => {
    if (socket.current?.readyState !== WebSocket.OPEN) return;
    socket.current.send(JSON.stringify({ type: isTyping ? "user_typing" : "user_stopped_typing" }));
  };

  return <LiveContext.Provider value={{ status, typing: Object.values(typing), sayTyping }}>{children}</LiveContext.Provider>;
}

export function useLive(): Live {
  const live = useContext(LiveContext);
  if (!live) throw new Error("useLive must be used within a LiveProvider");
  return live;
}
