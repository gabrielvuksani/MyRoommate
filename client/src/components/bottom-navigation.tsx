import { Calendar, CheckSquare, DollarSign, Home, MessageSquare } from "lucide-react";
import { Link, useLocation } from "wouter";

const tabs = [
  { path: "/", label: "Home", Icon: Home },
  { path: "/chores", label: "Chores", Icon: CheckSquare },
  { path: "/expenses", label: "Expenses", Icon: DollarSign },
  { path: "/calendar", label: "Calendar", Icon: Calendar },
  { path: "/messages", label: "Chat", Icon: MessageSquare },
];

export default function BottomNavigation() {
  const [location] = useLocation();
  const activeIndex = tabs.findIndex((tab) => tab.path === location);

  return (
    <div className="bottom-nav-container">
      <nav aria-label="Main" className="bottom-nav">
        {activeIndex !== -1 && <div className="nav-indicator" style={{ "--indicator-translate": activeIndex } as React.CSSProperties} />}
        {tabs.map(({ path, label, Icon }, index) => (
          <Link
            key={path}
            href={path}
            aria-current={index === activeIndex ? "page" : undefined}
            className={`nav-tab focus-inset ${index === activeIndex ? "nav-tab-active" : ""}`}
          >
            <span className="nav-tab-content">
              <Icon size={18} aria-hidden />
              <span>{label}</span>
            </span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
