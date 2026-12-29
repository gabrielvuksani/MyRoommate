import { showMoney, toCents } from "@shared/money";
import type { Expense } from "@shared/schema";
import { pushToHousehold } from "./push";
import { announce, disconnectUser } from "./realtime";
import type { Moved } from "./storage";

/** Tells everyone at home about a new bill, except whoever added it. The timer adds bills for nobody in particular. */
export function billAdded(bill: Expense, byUserId?: string) {
  announce(bill.householdId, "bills");
  void pushToHousehold(bill.householdId, {
    title: "New expense",
    body: `${bill.title}: ${showMoney(toCents(bill.amount))}`,
    kind: "expense",
    about: ["bill", bill.id],
    url: "/expenses",
  }, { except: byUserId });
}

/** After someone has moved: their live connections end, and the people at both homes find out. */
export function movedOut(userId: string, { from, stoppedBills, addedBills }: Moved) {
  disconnectUser(userId);
  for (const bill of addedBills) billAdded(bill);
  if (!from) return;
  announce(from, "members");
  if (stoppedBills.length === 0) return;
  const titles = stoppedBills.map(({ title }) => title);
  const [it, name] = titles.length === 1 ? ["it", `“${titles[0]}”`] : ["them", `${titles.length} bills`];
  void pushToHousehold(from, {
    title: `${name} stopped repeating`,
    body: `${titles.length > 1 ? `${titles.join(", ")}. ` : ""}Someone on ${it} moved out. Add ${it} again to keep ${it} going.`,
    kind: "expense",
    about: ["stopped", ...stoppedBills.map(({ id }) => id)],
    url: "/expenses",
  });
}
