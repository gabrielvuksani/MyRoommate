import { createContext, useContext, useEffect, useState } from "react";

type Theme = "light" | "dark" | "auto";

interface ThemeContextType {
  theme: Theme;
  effectiveTheme: "light" | "dark";
  setTheme: (theme: Theme) => void;
}

declare global {
  interface Window {
    /** Makes the page light or dark. It is in index.html. */
    showTheme: (theme: Theme) => void;
  }
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const systemIsDark = window.matchMedia("(prefers-color-scheme: dark)");
const themeOfSystem = () => (systemIsDark.matches ? "dark" : "light");

function savedTheme(): Theme {
  const saved = localStorage.getItem("theme");
  return saved === "light" || saved === "dark" ? saved : "auto";
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState(savedTheme);
  const [effectiveTheme, setEffectiveTheme] = useState<"light" | "dark">(themeOfSystem);

  useEffect(() => {
    const follow = () => setEffectiveTheme(themeOfSystem());
    systemIsDark.addEventListener("change", follow);
    return () => systemIsDark.removeEventListener("change", follow);
  }, []);

  useEffect(() => {
    window.showTheme(theme);
    localStorage.setItem("theme", theme);
  }, [theme, effectiveTheme]);

  return (
    <ThemeContext.Provider value={{ theme, effectiveTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
