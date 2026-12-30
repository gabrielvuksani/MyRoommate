import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Changed, LiveMessage } from "@shared/live";
import type { Sent } from "@shared/schema";
import { useAuth } from "@/hooks/use-auth";
import { useHousehold } from "@/hooks/use-household";
import { addMessage } from "./messages";
import { askHome, queryClient } from "./queryClient";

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
  bills: ["/api/expenses", "/api/balance"],
  chores: ["/api/chores"],
  events: ["/api/calendar"],
  members: "everything",
};

export function refresh(what: Changed) {
  const paths = refreshes[what];
  if (paths === "everything") void queryClient.invalidateQueries();
  else paths.forEach((path) => void queryClient.invalidateQueries({ queryKey: [path] }));
}

interface Told {
  status: (status: Live["status"]) => void;
  /** Someone types, or with null for the name, has stopped. */
  typist: (id: string, name: string | null) => void;
}

/** Keeps a line open to the server for one home, and opens it again when it drops. The server knows who you are from your sign-in. */
export function openLine(home: string, told: Told) {
  let stopped = false;
  let isOurs = false;
  let attempts = 0;
  let retry: ReturnType<typeof setTimeout>;
  let socket: WebSocket;

  const receive = (message: Sent<LiveMessage>) => {
    switch (message.type) {
      case "connection_confirmed":
        // The server heard of a move before this page did. Nothing on that line belongs on this screen, and nothing
        // typed here belongs there, so it closes. The next try asks again.
        if (message.home !== home) {
          void askHome();
          return socket.close();
        }
        // Anything may have changed while there was no connection.
        if (attempts > 0) void queryClient.invalidateQueries();
        attempts = 0;
        isOurs = true;
        return told.status("connected");
      case "changed":
        return refresh(message.what);
      case "new_message":
        return addMessage(message.message);
      case "user_typing":
        return told.typist(message.userId, message.userName);
      case "user_stopped_typing":
        return told.typist(message.userId, null);
    }
  };

  const connect = () => {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
    socket.onmessage = (event) => receive(JSON.parse(event.data));
    socket.onclose = (event) => {
      isOurs = false;
      if (stopped) return;
      told.status("offline");
      if (event.code === CHECK_AGAIN) void queryClient.invalidateQueries();
      retry = setTimeout(connect, Math.min(500 * 1.5 ** attempts++, MAX_WAIT));
    };
  };
  told.status("connecting");
  connect();

  return {
    say: (type: "user_typing" | "user_stopped_typing") => {
      if (isOurs && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type }));
    },
    close: () => {
      stopped = true;
      clearTimeout(retry);
      socket.close();
    },
  };
}

/** The app's one live connection, for the home on the screen. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const userId = useAuth().user?.id;
  const householdId = useHousehold().data?.id;
  const [status, setStatus] = useState<Live["status"]>("connecting");
  const [typing, setTyping] = useState<Record<string, string>>({});
  const line = useRef<ReturnType<typeof openLine> | null>(null);

  useEffect(() => {
    if (!userId || !householdId) return;

    const typingEnds = new Map<string, ReturnType<typeof setTimeout>>();
    const setTypist = (id: string, name: string | null) => {
      clearTimeout(typingEnds.get(id));
      setTyping(({ [id]: _, ...others }) => (name ? { ...others, [id]: name } : others));
      if (name) typingEnds.set(id, setTimeout(() => setTypist(id, null), 3000));
    };
    line.current = openLine(householdId, { status: setStatus, typist: setTypist });

    return () => {
      line.current?.close();
      typingEnds.forEach(clearTimeout);
      setTyping({});
    };
  }, [userId, householdId]);

  const sayTyping = (isTyping: boolean) => line.current?.say(isTyping ? "user_typing" : "user_stopped_typing");

  return <LiveContext.Provider value={{ status, typing: Object.values(typing), sayTyping }}>{children}</LiveContext.Provider>;
}

export function useLive(): Live {
  const live = useContext(LiveContext);
  if (!live) throw new Error("useLive must be used within a LiveProvider");
  return live;
}
