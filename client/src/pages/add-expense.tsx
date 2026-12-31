import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Calendar, DollarSign, Users } from "lucide-react";
import { useLocation } from "wouter";
import { billRepeats, isDay, nextBillDate, repeatName, type Repeats } from "@shared/dates";
import { formatCents, parseHundredths, sharesFor, showMoney, toCents, type SplitType } from "@shared/money";
import { expenseCategories } from "@/lib/categories";
import { writeDate } from "@/lib/dates";
import { Fleeting } from "@/lib/focus";
import { refresh } from "@/lib/live";
import { apiRequest } from "@/lib/queryClient";
import { useHomeTime, useHousehold, useNames } from "@/hooks/use-household";
import BackButton from "@/components/back-button";
import { Choice } from "@/components/choice";
import { Field, FieldError, focusFirstProblem, inputClass } from "@/components/field";
import { waitingFor } from "@/components/load-state";
import { SubmitBar } from "@/components/submit-bar";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

const titleIdeas: Record<string, string[]> = {
  groceries: ["Weekly Groceries", "Costco Run", "Fresh Produce"],
  utilities: ["Electricity Bill", "Gas Bill", "Water Bill"],
  rent: ["Monthly Rent", "Security Deposit", "Parking Fee"],
  internet: ["Internet Bill", "WiFi Setup", "Router"],
  transportation: ["Gas", "Uber/Lyft", "Bus Pass"],
  dining: ["Dinner Out", "Pizza Night", "Coffee Run"],
  entertainment: ["Movie Tickets", "Concert", "Streaming"],
  cleaning: ["Toilet Paper", "Detergent", "Supplies"],
  maintenance: ["Plumber", "Handyman", "Repairs"],
};

const chip = "min-h-11 px-4 rounded-xl text-sm font-medium";
const chipStyle = { background: "var(--surface-secondary)", color: "var(--text-secondary)", border: "1px solid var(--border)" };
const wrongAmount = "Use a number like 12.50, with at most two decimals";

export default function AddExpense() {
  const [, setLocation] = useLocation();
  const { today } = useHomeTime();
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [triedToSave, setTriedToSave] = useState(false);
  // One id for this draft. If an answer gets lost and it is saved again, it is still one bill.
  const [id] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useState({
    title: "",
    amount: "",
    category: "",
    notes: "",
    date: today,
    paidBy: "",
    splitType: "equal" as SplitType,
    typedShares: {} as Record<string, string>,
    isRecurring: false,
    frequency: "monthly" as Repeats,
  });
  const update = (changes: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...changes }));

  const householdQuery = useHousehold();
  const waiting = waitingFor("your household", householdQuery);
  const members = householdQuery.data?.members ?? [];
  const nameOf = useNames();
  // Someone can move out while this is open. Then nobody is chosen.
  const paidBy = members.some(({ userId }) => userId === draft.paidBy) ? draft.paidBy : "";

  useEffect(() => {
    window.scrollTo(0, 0);
    const handleScroll = () => setHeaderScrolled(window.scrollY > 20);
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const total = parseHundredths(draft.amount);
  const typed = members.map(({ userId }) => {
    const text = draft.typedShares[userId]?.trim() ?? "";
    return text === "" ? 0 : parseHundredths(text);
  });
  const shares = total ? sharesFor(draft.splitType, total, typed) : null;
  // Every amount is fine by itself, but together they are not the bill.
  const sharesOff = triedToSave && !!total && !shares && !typed.includes(null);
  const typedTotal = formatCents(typed.reduce<number>((sum, share) => sum + (share ?? 0), 0));

  const missing = (value: string, message: string) => triedToSave && !value.trim() && message;
  const problems = {
    title: missing(draft.title, "Say what it was for"),
    amount:
      missing(draft.amount, "Enter the amount") ||
      (draft.amount.trim() !== "" && total === null && wrongAmount) ||
      (triedToSave && total === 0 && "The amount must be more than zero"),
    date: triedToSave && !isDay(draft.date) && "Choose a date",
    paidBy: missing(paidBy, "Choose who paid"),
  };

  const createMutation = useMutation({
    mutationFn: (amounts: number[]) =>
      apiRequest("POST", "/api/expenses", {
        expense: {
          id,
          title: draft.title,
          amount: formatCents(total!),
          category: draft.category || null,
          notes: draft.notes.trim() || null,
          date: draft.date,
          paidBy,
          splitType: draft.splitType,
          repeats: draft.isRecurring ? draft.frequency : null,
        },
        splits: members
          .map(({ userId }, i) => ({ userId, amount: formatCents(amounts[i]) }))
          .filter((_, i) => draft.splitType === "equal" || amounts[i] > 0),
      }),
    onSuccess: () => refresh("bills"),
  });

  const save = () => {
    setTriedToSave(true);
    if (draft.title.trim() && isDay(draft.date) && paidBy && shares) createMutation.mutate(shares, { onSuccess: () => setLocation("/expenses") }); // unless they have left this page by then
    else focusFirstProblem();
  };

  return (
    <div className="page-container page-transition">
      <div className={`floating-header ${headerScrolled ? "scrolled" : ""}`}>
        <div className="page-header">
          <div className="flex items-center space-x-3">
            <BackButton to="/expenses" />
            <div>
              <h1 className="page-title">Create Expense</h1>
              <p className="page-subtitle">Add & split a new expense</p>
            </div>
          </div>
        </div>
      </div>

      <div className="content-with-header px-6 space-y-6 pb-6">
        {waiting ?? (
          <>
            <Card className="glass-card">
              <CardContent className="p-6 space-y-4">
                <div className="flex items-center space-x-3 mb-4">
                  <div className="w-12 h-12 rounded-xl flex items-center justify-center" style={{ background: "var(--primary-fill)" }}>
                    <DollarSign size={24} className="text-white" aria-hidden />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold" style={{ color: "var(--text-primary)" }}>Expense Details</h2>
                    <p className="text-sm" style={{ color: "var(--text-secondary)" }}>What did you spend money on?</p>
                  </div>
                </div>

                <Field label="What did you pay for?" hideLabel error={problems.title}>
                  {(field) => (
                    <input
                      {...field}
                      placeholder="What did you pay for?"
                      maxLength={255}
                      value={draft.title}
                      onChange={(e) => update({ title: e.target.value })}
                      className={`${inputClass} text-lg font-medium`}
                    />
                  )}
                </Field>

                <Field label="Amount in dollars" hideLabel error={problems.amount}>
                  {(field) => (
                    <div className="relative">
                      <span aria-hidden className="absolute z-10 left-4 top-1/2 -translate-y-1/2 text-xl font-medium" style={{ color: "var(--text-secondary)" }}>$</span>
                      <input
                        {...field}
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="0.00"
                        value={draft.amount}
                        onChange={(e) => update({ amount: e.target.value })}
                        className={`${inputClass} pl-10 text-xl font-bold`}
                      />
                    </div>
                  )}
                </Field>

                <div className="flex flex-wrap gap-2">
                  {[10, 25, 50, 100].map((amount) => (
                    <button key={amount} type="button" onClick={() => update({ amount: String(amount) })} className={chip} style={chipStyle}>
                      ${amount}
                    </button>
                  ))}
                </div>

                <Select value={draft.category} onValueChange={(category) => update({ category })}>
                  <SelectTrigger aria-label="Category" className={inputClass}>
                    <SelectValue placeholder="Select category..." />
                  </SelectTrigger>
                  <SelectContent>
                    {expenseCategories.map((category) => (
                      <SelectItem key={category.value} value={category.value}>{category.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {!draft.title && titleIdeas[draft.category] && (
                  <Fleeting className="space-y-3">
                    <p className="text-sm font-medium" style={{ color: "var(--text-secondary)" }}>Common {draft.category} expenses</p>
                    <div className="flex flex-wrap gap-2">
                      {titleIdeas[draft.category].map((title) => (
                        <button key={title} type="button" onClick={() => update({ title })} className={chip} style={chipStyle}>
                          {title}
                        </button>
                      ))}
                    </div>
                  </Fleeting>
                )}

                <Field label="Date" hideLabel error={problems.date}>
                  {(field) => (
                    <input {...field} type="date" value={draft.date} onChange={(e) => update({ date: e.target.value })} className={inputClass} />
                  )}
                </Field>

                <Field label="Note" hideLabel>
                  {(field) => (
                    <textarea
                      {...field}
                      placeholder="Add a note (optional)"
                      rows={3}
                      value={draft.notes}
                      onChange={(e) => update({ notes: e.target.value })}
                      className="w-full px-4 py-3 rounded-xl resize-none text-base"
                    />
                  )}
                </Field>
              </CardContent>
            </Card>

            <Card className="glass-card">
              <CardContent className="p-6 space-y-4">
                <div className="flex items-center space-x-3 mb-4">
                  <div className="w-12 h-12 rounded-xl flex items-center justify-center" style={{ background: "var(--primary-fill)" }}>
                    <Users size={24} className="text-white" aria-hidden />
                  </div>
                  <div>
                    <h2 className="text-lg font-semibold" style={{ color: "var(--text-primary)" }}>Split Details</h2>
                    <p className="text-sm" style={{ color: "var(--text-secondary)" }}>How should this be divided?</p>
                  </div>
                </div>

                <Field label="Who paid" hideLabel error={problems.paidBy}>
                  {(field) => (
                    <Select value={paidBy} onValueChange={(paidBy) => update({ paidBy })}>
                      <SelectTrigger {...field} className={inputClass}>
                        <SelectValue placeholder="Who paid for this?" />
                      </SelectTrigger>
                      <SelectContent>
                        {members.map((member) => (
                          <SelectItem key={member.userId} value={member.userId}>
                            {nameOf(member.userId)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </Field>

                <Select
                  value={draft.splitType}
                  onValueChange={(splitType) => update({ splitType: splitType as SplitType, typedShares: {} })}
                >
                  <SelectTrigger aria-label="How to split" className={inputClass}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="equal">Equal Split</SelectItem>
                    <SelectItem value="custom">Custom Amounts</SelectItem>
                    <SelectItem value="percentage">Percentage Split</SelectItem>
                  </SelectContent>
                </Select>

                {draft.splitType !== "equal" && !!total && !typed.includes(null) && (
                  <div>
                    <p className="text-sm font-medium" style={{ color: "var(--text-secondary)" }}>
                      {draft.splitType === "percentage" ? `Total ${typedTotal}% of 100%` : `Total ${showMoney(toCents(typedTotal))} of ${showMoney(total)}`}
                    </p>
                    {sharesOff && <FieldError id="shares-off">The shares need to add up before you can save</FieldError>}
                  </div>
                )}

                <ul className="space-y-3">
                  {members.map((member, i) => {
                    const name = nameOf(member.userId);
                    const isPercent = draft.splitType === "percentage";
                    return (
                      <Fleeting as="li" key={member.userId} className="text-sm" style={{ color: "var(--text-primary)" }}>
                        {draft.splitType === "equal" ? (
                          <div className="flex justify-between gap-3 font-medium">
                            <span className="min-w-0 break-words">{name}</span>
                            <span>{shares ? showMoney(shares[i]) : "$0.00"}</span>
                          </div>
                        ) : (
                          <Field
                            label={`${name}'s ${isPercent ? "percentage" : "amount"}`}
                            hideLabel
                            error={typed[i] === null && wrongAmount}
                          >
                            {(field) => (
                              <div className="flex items-center gap-3">
                                <span aria-hidden className="flex-1 min-w-0 break-words font-medium">{name}</span>
                                {isPercent && shares && <span style={{ color: "var(--text-secondary)" }}>{showMoney(shares[i])}</span>}
                                <div className="relative w-28">
                                  <span
                                    aria-hidden
                                    className={`absolute z-10 top-1/2 -translate-y-1/2 ${isPercent ? "right-3" : "left-3"}`}
                                    style={{ color: "var(--text-secondary)" }}
                                  >
                                    {isPercent ? "%" : "$"}
                                  </span>
                                  <input
                                    {...field}
                                    aria-invalid={field["aria-invalid"] || sharesOff}
                                    aria-describedby={field["aria-describedby"] ?? (sharesOff ? "shares-off" : undefined)}
                                    inputMode="decimal"
                                    autoComplete="off"
                                    placeholder="0"
                                    value={draft.typedShares[member.userId] ?? ""}
                                    onChange={(e) => update({ typedShares: { ...draft.typedShares, [member.userId]: e.target.value } })}
                                    className={`w-full h-11 rounded-lg text-center text-base ${isPercent ? "pl-2 pr-7" : "pl-7 pr-2"}`}
                                  />
                                </div>
                              </div>
                            )}
                          </Field>
                        )}
                      </Fleeting>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>

            <Card className="glass-card">
              <CardContent className="p-6 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center space-x-3">
                    <div className="w-12 h-12 rounded-xl flex items-center justify-center" style={{ background: "var(--primary-fill)" }}>
                      <Calendar size={24} className="text-white" aria-hidden />
                    </div>
                    <div>
                      <h2 className="text-lg font-semibold" style={{ color: "var(--text-primary)" }}>Recurring Expense</h2>
                      <p className="text-sm" style={{ color: "var(--text-secondary)" }}>Repeat this expense automatically</p>
                    </div>
                  </div>
                  <Switch aria-label="Recurring expense" checked={draft.isRecurring} onCheckedChange={(isRecurring) => update({ isRecurring })} />
                </div>

                {draft.isRecurring && (
                  <Choice
                    label="How often"
                    hideLabel
                    value={draft.frequency}
                    onChange={(frequency) => update({ frequency: frequency as Repeats })}
                    options={billRepeats.map((repeats) => [repeats, repeatName(repeats)])}
                    hint={isDay(draft.date) ? `A new bill is added on ${writeDate(nextBillDate(draft.date, draft.frequency, today), today)}, and so on.` : null}
                  />
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>

      {!waiting && <SubmitBar label="Create Expense" pendingLabel="Creating…" isPending={createMutation.isPending} onSubmit={save} />}
    </div>
  );
}
