/** The one message at the top of the app. It stays until it is dismissed or something saves. */
let message: string | null = null;
const listeners = new Set<() => void>();

function set(next: string | null) {
  message = next;
  listeners.forEach((listener) => listener());
}

export const notice = {
  show: (text: string) => set(text),
  clear: () => set(null),
  get: () => message,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
