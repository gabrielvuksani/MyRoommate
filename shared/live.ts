import type { MessageDetails } from "./schema";

/** What can change in a household while someone else is looking at it. */
export type Changed = "bills" | "chores" | "events" | "members";

/** Everything the server says over the live connection. */
export type LiveMessage =
  | { type: "connection_confirmed"; home: string } // everything after it is about this home
  | { type: "pong" }
  | { type: "changed"; what: Changed }
  | { type: "new_message"; message: MessageDetails }
  | { type: "user_typing" | "user_stopped_typing"; userId: string; userName: string };
