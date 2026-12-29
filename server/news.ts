import { showMoney, toCents } from "@shared/money";
import type { Expense } from "@shared/schema";
import { pushToHousehold } from "./push";
import { announce, disconnectUser } from "./realtime";
import type { Left } from "./storage";

/** Tells everyone at home about a new bill, except whoever added it. The timer adds bills for nobody in particular. */
export function billAdded(bill: Expense, byUserId?: string) {
  announce(bill.householdId, "bills");
  void pushToHousehold(bill.householdId, {
    title: "New expense",
    body: `${bill.title}: ${showMoney(toCents(bill.amount))}`,
    kind: "expense",
    tag: "new-expense",
    url: "/expenses",
  }, byUserId);
}

/** After someone has moved out: their live connections end, and the people who stay find out. */
export function movedOut(userId: string, left: Left | null) {
  disconnectUser(userId);
  if (!left) return;
  announce(left.householdId, "members");
  const bills = left.stoppedBills;
  if (bills.length === 0) return;
  const [it, name] = bills.length === 1 ? ["it", `“${bills[0]}”`] : ["them", `${bills.length} bills`];
  void pushToHousehold(left.householdId, {
    title: `${name} stopped repeating`,
    body: `${bills.length > 1 ? `${bills.join(", ")}. ` : ""}Someone on ${it} moved out. Add ${it} again to keep ${it} going.`,
    kind: "expense",
    tag: "bill-stopped",
    url: "/expenses",
  });
}
