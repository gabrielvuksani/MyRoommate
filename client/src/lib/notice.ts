/**
 * The one message at the top of the app. It stays until it is dismissed, something saves, or they leave the page or the
 * account it was for.
 */
let message: string | null = null;
let page = "";
let person = 0;
const listeners = new Set<() => void>();

function set(next: string | null) {
  message = next;
  page = location.pathname;
  listeners.forEach((listener) => listener());
}

export const notice = {
  show: (text: string) => set(text),
  clear: () => set(null),
  /** Someone else is there from now on, or nobody. */
  personChanged: () => {
    person += 1;
    set(null);
  },
  /** Who is there now: a number, and another one for each person who comes. */
  person: () => person,
  /** Someone went to another page. What was said for the page they came to stays, however soon that was. */
  pageChanged: () => {
    if (message && page !== location.pathname) set(null);
  },
  get: () => message,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
