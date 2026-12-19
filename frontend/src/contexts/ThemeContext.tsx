import { useState, useLayoutEffect, type ReactNode } from "react";
import { ThemeContext, type Theme } from "./useTheme";

const appearanceKey = "expense-tracker:carbon:appearance";

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => {
    const stored = localStorage.getItem(appearanceKey);
    return stored === "light" || stored === "system" ? stored : "dark";
  });

  useLayoutEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "system" ? media.matches : theme === "dark";
      document.documentElement.classList.toggle("dark", dark);
    };
    apply();
    localStorage.setItem(appearanceKey, theme);
    if (theme === "system") {
      media.addEventListener("change", apply);
      return () => media.removeEventListener("change", apply);
    }
  }, [theme]);

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
}
