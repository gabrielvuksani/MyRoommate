import type { ChoreDetails, Sent } from "@shared/schema";

export type ChoreRow = Sent<ChoreDetails>;

const priorityOrder = { urgent: 4, high: 3, medium: 2, low: 1 };
export const isLate = (chore: ChoreRow) => chore.status !== "done" && !!chore.dueDate && new Date(chore.dueDate) < new Date();

function byUrgency(a: ChoreRow, b: ChoreRow) {
  if (isLate(a) !== isLate(b)) return isLate(a) ? -1 : 1;
  const priority = priorityOrder[b.priority] - priorityOrder[a.priority];
  if (priority !== 0 || !a.dueDate || !b.dueDate) return priority;
  return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
}

/** What still has to be done, most urgent first, and what is done, newest first. */
export function sortChores(chores: ChoreRow[]) {
  return {
    open: chores.filter((chore) => chore.status !== "done").sort(byUrgency),
    done: chores.filter((chore) => chore.status === "done").sort((a, b) => Date.parse(b.completedAt!) - Date.parse(a.completedAt!)),
  };
}

/** What each person has finished, whoever it was meant for. */
export const doneBy = (chores: ChoreRow[], userId: string): ChoreRow[] => chores.filter((chore) => chore.completedBy === userId);
