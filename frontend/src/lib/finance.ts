export interface Category {
  id: string;
  name: string;
  icon: string;
}

export interface Transaction {
  id: string;
  date: string;
  description: string;
  amount: number;
  type: "DEBIT" | "CREDIT";
  paymentMode: string;
  category: Category | null;
  isSplit: boolean;
  splits: { id: string; categoryId: string; amount: number; category: Category }[];
}

export const paymentModes = { UPI: "UPI", CARD: "Card", CASH: "Cash", BANK: "Bank" };

const currency = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", minimumFractionDigits: 0, maximumFractionDigits: 2,
});

export const money = (value: number) => currency.format(value);

export function localDate(date: Date) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

export function transactionDate(value: string) {
  return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
