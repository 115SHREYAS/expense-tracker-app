import type { OverviewSettings } from "../lib/overview";
import { createContext, useContext } from "react";
import { money } from "../lib/format";

export const Privacy = createContext(false);
export const LedgerVersion = createContext(0);
const masked = () => "••••";
export function useAmounts() {
  const hidden = useContext(Privacy);
  return {
    hidden,
    money: hidden ? masked : money,
    cash: hidden ? masked : (paise: number) => money(paise === 0 ? 0 : paise / 100),
  };
}

export const OverviewPreferences = createContext<{
  settings: OverviewSettings;
  save: (value: OverviewSettings) => void;
}>({ settings: { accent: "orange", hidden: [] }, save: () => {} });
