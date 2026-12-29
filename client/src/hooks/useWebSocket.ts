import { useEffect, useRef } from "react";

interface UseWebSocketProps {
  onMessage?: (data: any) => void;
  onConnect?: () => void;
  onDisconnect?: () => void;
  userId?: string;
  householdId?: string;
}

const MAX_WAIT = 30_000;
const NOT_A_MEMBER = 4001;

/** Live updates for the signed-in household. The server knows who you are from your session. */
export function useWebSocket({ userId, householdId, ...callbacks }: UseWebSocketProps = {}) {
  const socket = useRef<WebSocket | null>(null);
  // Always call the latest callbacks without reconnecting on every render.
  const latest = useRef(callbacks);
  latest.current = callbacks;

  useEffect(() => {
    if (!userId || !householdId) return;

    let stopped = false;
    let attempts = 0;
    let retry: ReturnType<typeof setTimeout>;

    const connect = () => {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      socket.current = ws;

      ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        if (data.type === "connection_confirmed") {
          attempts = 0;
          latest.current.onConnect?.();
        }
        latest.current.onMessage?.(data);
      };
      ws.onclose = (event) => {
        if (stopped) return;
        latest.current.onDisconnect?.();
        if (event.code === NOT_A_MEMBER) return;
        retry = setTimeout(connect, Math.min(500 * 1.5 ** attempts++, MAX_WAIT));
      };
    };
    connect();

    return () => {
      stopped = true;
      clearTimeout(retry);
      socket.current?.close();
    };
  }, [userId, householdId]);

  const sendMessage = (message: { type: string }) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(message));
  };

  return { sendMessage };
}
