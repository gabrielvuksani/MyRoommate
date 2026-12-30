import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Calendar, Coffee, Home, MessageCircle, Send, ShoppingCart } from "lucide-react";
import { MAX_MESSAGE } from "@shared/rules";
import { useAuth } from "@/hooks/use-auth";
import { useHousehold } from "@/hooks/use-household";
import { useKeyboard } from "@/hooks/use-keyboard";
import { useLive } from "@/lib/live";
import { addMessage, useMessages } from "@/lib/messages";
import { apiRequest } from "@/lib/queryClient";
import { ErrorNote } from "@/components/error-note";
import { waitingFor } from "@/components/load-state";
import MessageBubble from "@/components/message-bubble";
import { Card, CardContent } from "@/components/ui/card";

const starters = [
  { icon: Coffee, text: "Who wants to grab coffee?", color: "text-amber-600" },
  { icon: Home, text: "House meeting tonight?", color: "text-blue-600" },
  { icon: ShoppingCart, text: "Need anything from the store?", color: "text-green-600" },
  { icon: Calendar, text: "Plans for the weekend?", color: "text-purple-600" },
];

const statusLooks = {
  connected: { text: "Connected", dot: "bg-green-500" },
  connecting: { text: "Connecting…", dot: "bg-yellow-500 animate-pulse" },
  offline: { text: "Offline", dot: "bg-red-500" },
};

const smallButton = "min-h-11 px-4 rounded-xl text-sm font-semibold";
/** Less than a message, so whoever has scrolled up to read one is left alone. */
const AT_THE_END = 40;

export default function Messages() {
  const [text, setText] = useState("");
  // Messages that did not go out while something newer was already being typed.
  const [unsent, setUnsent] = useState<string[]>([]);
  const [isTyping, setIsTyping] = useState(false);
  const user = useAuth().user!;
  const live = useLive();
  const keyboard = useKeyboard();

  const list = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const typingEnds = useRef<ReturnType<typeof setTimeout>>(undefined);

  const { chat, messages } = useMessages(useHousehold().data!.id);
  const waiting = waitingFor("your chat", chat);

  // Follow new messages from the end of the chat, and stay put when older ones appear above.
  const newest = messages.at(-1)?.id;
  const oldest = messages[0]?.id;
  const seen = useRef<{ newest?: string; height: number }>({ height: 0 });
  const isAtTheEnd = useRef(true);
  useLayoutEffect(() => {
    const element = list.current;
    if (!element || !newest) return;
    if (newest === seen.current.newest) element.scrollTop += element.scrollHeight - seen.current.height;
    else if (isAtTheEnd.current || messages.at(-1)?.userId === user.id) element.scrollTop = element.scrollHeight;
    seen.current = { newest, height: element.scrollHeight };
  }, [newest, oldest]);
  // The box grows, the phone is turned, its keyboard opens or someone starts typing: at the end, the newest
  // stays in view, and further up nothing moves.
  useEffect(() => {
    const element = list.current!;
    const look = () => {
      isAtTheEnd.current = element.scrollTop + element.clientHeight > element.scrollHeight - AT_THE_END;
    };
    const resized = new ResizeObserver(() => {
      if (isAtTheEnd.current && seen.current.newest) element.scrollTop = element.scrollHeight;
    });
    element.addEventListener("scroll", look);
    for (const part of [element, content.current!]) resized.observe(part);
    return () => {
      element.removeEventListener("scroll", look);
      resized.disconnect();
    };
  }, []);

  // As high as what is in it, up to a part of what can be seen.
  useLayoutEffect(() => {
    if (!box.current || !list.current) return;
    const { scrollTop } = list.current; // Measuring makes the box small for a moment, and the list would move along.
    box.current.style.height = "auto";
    box.current.style.height = `${Math.min(box.current.scrollHeight, 120, keyboard.height * 0.3)}px`;
    list.current.scrollTop = scrollTop;
  }, [text, keyboard.height]);

  const stopTyping = () => {
    clearTimeout(typingEnds.current);
    setIsTyping(false);
    live.sayTyping(false);
  };
  const type = (value: string) => {
    setText(value);
    if (!isTyping) live.sayTyping(true);
    setIsTyping(true);
    clearTimeout(typingEnds.current);
    typingEnds.current = setTimeout(stopTyping, 2000);
  };
  useEffect(() => () => clearTimeout(typingEnds.current), []);

  const sendMutation = useMutation({
    mutationFn: async (content: string) => (await apiRequest("POST", "/api/messages", { content })).json(),
    onSuccess: addMessage,
    onError: (_error, content) => {
      if (box.current?.value) setUnsent((current) => [...current, content]);
      else setText(content);
    },
    meta: { inline: true },
  });

  const tooLong = text.trim().length > MAX_MESSAGE;
  const canSend = text.trim() !== "" && !tooLong && !sendMutation.isPending;
  const send = () => {
    if (!canSend) return;
    stopTyping();
    setText("");
    sendMutation.mutate(text.trim());
  };
  const dropUnsent = (index: number) => setUnsent((current) => current.filter((_, i) => i !== index));

  return (
    <div
      className={`flex flex-col page-transition ${keyboard.height <= 500 ? "chat-low" : ""}`}
      style={{ height: `calc(100dvh - ${keyboard.behind}px)` }}
    >
      <div className={`chat-header fixed top-0 left-0 right-0 z-50 ${keyboard.isTight ? "sr-only" : ""}`}>
        <div className="page-header bg-transparent max-w-[430px] mx-auto">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="page-title">Messages</h1>
              <p className="page-subtitle">Chat with your household</p>
            </div>
            <div role="status" className="flex items-center space-x-2">
              <div aria-hidden className={`w-2 h-2 rounded-full ${statusLooks[live.status].dot}`} />
              <span className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>{statusLooks[live.status].text}</span>
            </div>
          </div>
        </div>
      </div>

      <div
        ref={list}
        tabIndex={0}
        aria-label="Messages"
        role="region"
        className="focus-inset flex-1 min-h-0 overflow-y-auto messages-content px-6 pb-4 low:pb-1"
      >
        <div ref={content}>
          {waiting ??
            (messages.length === 0 ? (
              <Card className="glass-card">
                <CardContent className="p-6 text-center">
                  <MessageCircle className="w-12 h-12 mx-auto mb-4" style={{ color: "var(--text-tertiary)" }} aria-hidden />
                  <h2 className="font-semibold mb-2" style={{ color: "var(--text-primary)" }}>Start the conversation</h2>
                  <p className="text-sm mb-6" style={{ color: "var(--text-secondary)" }}>Be the first to send a message to your household</p>
                  <div className="grid grid-cols-2 gap-3">
                    {starters.map((starter) => (
                      <button
                        key={starter.text}
                        type="button"
                        onClick={() => {
                          setText(starter.text);
                          box.current?.focus();
                        }}
                        className="min-h-11 p-3 rounded-xl flex items-center text-left text-sm"
                        style={{ background: "var(--surface-secondary)", border: "1px solid var(--border-strong)", color: "var(--text-primary)" }}
                      >
                        <starter.icon className={`w-4 h-4 mr-2 shrink-0 ${starter.color}`} aria-hidden />
                        {starter.text}
                      </button>
                    ))}
                  </div>
                </CardContent>
              </Card>
            ) : (
              <>
                {chat.hasNextPage && (
                  <div className="text-center mb-4">
                    <button
                      type="button"
                      onClick={() => chat.fetchNextPage()}
                      disabled={chat.isFetchingNextPage}
                      className={smallButton}
                      style={{ background: "var(--surface-secondary)", border: "1px solid var(--border-strong)", color: "var(--text-primary)" }}
                    >
                      {chat.isFetchingNextPage ? "Loading…" : "Show earlier messages"}
                    </button>
                    {chat.isFetchNextPageError && (
                      <p role="alert" className="mt-2 text-sm" style={{ color: "var(--negative)" }}>{chat.error?.message}</p>
                    )}
                  </div>
                )}
                {messages.map((message) => (
                  <MessageBubble key={message.id} message={message} isOwn={message.userId === user.id} />
                ))}
                {live.typing.length > 0 && (
                  <p role="status" className="text-sm italic" style={{ color: "var(--text-secondary)" }}>
                    {live.typing.join(" and ")} {live.typing.length === 1 ? "is" : "are"} typing…
                  </p>
                )}
              </>
            ))}
        </div>
      </div>

      {!waiting && (
        // It takes the room it needs, and the list has the rest. What did not go out scrolls when it is a lot.
        <div
          className={`max-h-[60%] flex flex-col ${
            keyboard.isOpen ? "pb-5 low:pb-2" : "pb-[calc(108px+env(safe-area-inset-bottom,0px))] low:pb-[calc(var(--bar-gap)+62px)]"
          }`}
        >
          <div className="min-h-0 overflow-y-auto px-4">
            <div className="max-w-[398px] mx-auto space-y-2">
              {sendMutation.isError && unsent.length === 0 && (
                <ErrorNote onDismiss={sendMutation.reset}>Your message was not sent. {sendMutation.error.message}</ErrorNote>
              )}
              {unsent.map((content, index) => (
                <ErrorNote key={index}>
                  <p>This was not sent:</p>
                  <p className="font-medium line-clamp-2">{content}</p>
                  <button
                    type="button"
                    disabled={sendMutation.isPending}
                    className={`${smallButton} -ml-4`}
                    style={{ color: "var(--primary)" }}
                    onClick={() => {
                      dropUnsent(index);
                      sendMutation.mutate(content);
                    }}
                  >
                    Send again
                  </button>
                  <button type="button" className={smallButton} style={{ color: "var(--negative)" }} onClick={() => dropUnsent(index)}>
                    Discard
                  </button>
                </ErrorNote>
              ))}
            </div>
          </div>
          <div className="shrink-0 w-full px-4 pt-2 low:pt-1">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                send();
              }}
              className="message-box max-w-[398px] mx-auto flex items-end gap-3 rounded-3xl p-3 low:p-1"
              style={{
                background: "var(--surface-overlay)",
                border: "1px solid var(--border-strong)",
                boxShadow: "var(--shadow-md)",
                backdropFilter: "blur(25px) saturate(1.9)",
                WebkitBackdropFilter: "blur(25px) saturate(1.9)",
              }}
            >
              <div className="flex-1 min-w-0">
                <textarea
                  ref={box}
                  rows={1}
                  aria-label="Message"
                  placeholder="Type a message…"
                  aria-invalid={tooLong}
                  aria-describedby="message-length"
                  value={text}
                  onChange={(event) => type(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
                    event.preventDefault();
                    send();
                  }}
                  className="message-input block w-full resize-none px-3 py-2 text-base leading-[22px] overflow-y-auto"
                  style={{ color: "var(--text-primary)" }}
                />
                <p
                  id="message-length"
                  role="status"
                  className={text.length > MAX_MESSAGE - 500 ? "px-3 text-xs" : "sr-only"}
                  style={{ color: tooLong ? "var(--negative)" : "var(--text-secondary)" }}
                >
                  {text.length > MAX_MESSAGE - 500 &&
                    `${text.trim().length.toLocaleString("en-US")} of ${MAX_MESSAGE.toLocaleString("en-US")} characters${tooLong ? ". Shorten it to send." : ""}`}
                </p>
              </div>
              <button
                type="submit"
                // Keeps the keyboard open for the next one, and the button under the finger.
                onMouseDown={(event) => keyboard.isOpen && event.preventDefault()}
                disabled={!canSend}
                aria-label="Send"
                className="w-11 h-11 shrink-0 rounded-full flex items-center justify-center text-white bg-gradient-to-r from-emerald-700 to-cyan-700 shadow-lg disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Send size={18} aria-hidden />
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
