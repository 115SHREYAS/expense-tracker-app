import { useTheme } from "../contexts/useTheme";
import { Monitor, Moon, Sun } from "lucide-react";

export default function ThemeSwitch() {
  const { theme, setTheme } = useTheme();
  return (
    <div role="group" aria-label="Appearance" className="theme-switch">
      {([["light", Sun], ["system", Monitor], ["dark", Moon]] as const).map(([value, Icon]) => (
        <button key={value} aria-pressed={theme === value} aria-label={value + " theme"}
          title={value === "system" ? "Use device theme" : "Use " + value + " theme"}
          onClick={() => setTheme(value)}><Icon size={16} /></button>
      ))}
    </div>
  );
}
