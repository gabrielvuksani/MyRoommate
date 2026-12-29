import {
  Bath, BedDouble, Briefcase, Cake, CalendarDays, Car, CircleDollarSign, CookingPot, Dumbbell, Film, House, Leaf,
  PartyPopper, Plane, Receipt, Shirt, ShoppingCart, Sofa, SprayCan, StickyNote, Users, UtensilsCrossed, Wifi, Wrench, Zap,
  type LucideIcon,
} from "lucide-react";

export interface Category {
  value: string;
  label: string;
  Icon: LucideIcon;
  color: string;
}

const pick = (list: Category[], fallback: string) => (value?: string | null) =>
  list.find((c) => c.value === value?.toLowerCase()) ?? list.find((c) => c.value === fallback)!;

export const choreCategories: Category[] = [
  { value: "general", label: "General", Icon: House, color: "#6b7280" },
  { value: "kitchen", label: "Kitchen", Icon: CookingPot, color: "#c2410c" },
  { value: "bathroom", label: "Bathroom", Icon: Bath, color: "#0e7490" },
  { value: "bedroom", label: "Bedroom", Icon: BedDouble, color: "#7c3aed" },
  { value: "living", label: "Living room", Icon: Sofa, color: "#b45309" },
  { value: "outdoor", label: "Outdoor", Icon: Leaf, color: "#15803d" },
  { value: "laundry", label: "Laundry", Icon: Shirt, color: "#2563eb" },
  { value: "maintenance", label: "Maintenance", Icon: Wrench, color: "#6b7280" },
  { value: "shopping", label: "Shopping", Icon: ShoppingCart, color: "#047857" },
  { value: "finance", label: "Finance", Icon: CircleDollarSign, color: "#4d7c0f" },
];
export const choreCategory = pick(choreCategories, "general");

export const expenseCategories: Category[] = [
  { value: "groceries", label: "Groceries", Icon: ShoppingCart, color: "#047857" },
  { value: "utilities", label: "Utilities", Icon: Zap, color: "#2563eb" },
  { value: "rent", label: "Rent", Icon: House, color: "#7c3aed" },
  { value: "internet", label: "Internet", Icon: Wifi, color: "#0e7490" },
  { value: "transportation", label: "Transportation", Icon: Car, color: "#b45309" },
  { value: "dining", label: "Dining", Icon: UtensilsCrossed, color: "#be185d" },
  { value: "entertainment", label: "Entertainment", Icon: Film, color: "#c2410c" },
  { value: "cleaning", label: "Cleaning", Icon: SprayCan, color: "#0e7490" },
  { value: "maintenance", label: "Maintenance", Icon: Wrench, color: "#6b7280" },
  { value: "other", label: "Other", Icon: Receipt, color: "#6b7280" },
];
export const expenseCategory = pick(expenseCategories, "other");

/** The colors on offer for an event. */
export const eventColors: Record<string, string> = {
  "#3B82F6": "Blue", "#10B981": "Green", "#F59E0B": "Amber", "#EF4444": "Red", "#EC4899": "Pink",
  "#8B5CF6": "Purple", "#6366F1": "Indigo", "#14B8A6": "Teal", "#F97316": "Orange", "#6B7280": "Gray",
};
/** Each starts with one of those. */
export const eventTypes: Category[] = [
  { value: "meeting", label: "Meeting", Icon: Users, color: "#3B82F6" },
  { value: "appointment", label: "Appointment", Icon: Briefcase, color: "#10B981" },
  { value: "social", label: "Social", Icon: PartyPopper, color: "#F59E0B" },
  { value: "birthday", label: "Birthday", Icon: Cake, color: "#EC4899" },
  { value: "holiday", label: "Holiday", Icon: CalendarDays, color: "#8B5CF6" },
  { value: "travel", label: "Travel", Icon: Plane, color: "#6366F1" },
  { value: "workout", label: "Workout", Icon: Dumbbell, color: "#14B8A6" },
  { value: "study", label: "Study", Icon: StickyNote, color: "#F97316" },
  { value: "rent", label: "Rent", Icon: House, color: "#8B5CF6" },
  { value: "other", label: "Other", Icon: CalendarDays, color: "#6B7280" },
];
export const eventType = pick(eventTypes, "other");
/** The color someone chose, everywhere the event shows. */
export const eventColor = (event: { color: string | null; type: string | null }): string => event.color ?? eventType(event.type).color;

export const priorities = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
];
