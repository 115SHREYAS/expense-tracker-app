import api from "./api";

export interface Statement {
  id: string;
  closing: string;
  due: string;
  total: number;
  minimum: number;
  paid: number;
  remaining: number;
  unbilled: number;
  outstanding: number;
}
export interface BankRange {
  id: string;
  source: string;
  firstDay: string;
  lastDay: string;
  opening: number;
  balance: number;
}
export interface Account {
  id: string;
  name: string;
  type: string;
  opening: number | null;
  openedOn: string | null;
  change: number;
  balance: number | null;
  statements: Statement[];
  ranges: BankRange[];
  verified: { date: string; balance: number; stale: boolean } | null;
}
export interface Claim {
  id: string;
  person: string;
  amount: number;
  remaining: number;
}
export interface Bill extends Claim {
  date: string;
  bill: string;
  billId: string;
  receivable: boolean;
  externalBill: string | null;
  receipts: { id: string; amount: number }[];
}
export interface Friend {
  id: string;
  name: string;
}
export const personKey = (name: string) => name.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
export interface Ledger {
  friends: Friend[];
  claims: Bill[];
  accounts: Account[];
  toCollect: number;
  toPay: number;
  unassigned: number;
  schedules: {
    id: string;
    name: string;
    amount: number;
    start: string;
    months: number | null;
    next: string | null;
  }[];
  goals: { id: string; name: string }[];
}
export const getLedger = async () => (await api.get<Ledger>("/ledger")).data;
export const getCategories = async () => (await api.get<Category[]>("/categories")).data;
export const treatments = {
  EXPENSE: "Expense",
  INCOME: "Income",
  FRIEND: "Someone paid for me",
  TRANSFER: "Transfer",
  SETTLEMENT: "Repayment",
  REFUND: "Refund",
  REVIEW: "Needs review",
  PENDING: "Pending",
  MATCHED: "Matched",
};
export type Kind = keyof typeof treatments;
export const accountTypes = {
  BANK: "Bank account",
  CARD: "Credit card",
  CASH: "Cash",
  WALLET: "Wallet / UPI Lite",
  INVESTMENT: "Investment",
  LOAN: "Loan",
};
export const cents = (n: number | string) => Math.round(Number(n) * 100);
export const currentDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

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
  kind: Kind;
  personalAmount: number;
  income: number;
  revision: number;
  previousKind: Kind | null;
  accountId: string | null;
  counterId: string | null;
  categoryId: string | null;
  linkedId: string | null;
  externalBill: string | null;
  reference: string | null;
  app: string | null;
  source: string;
  scheduleId: string | null;
  contribution: { goalId: string } | null;
  account: Pick<Account, "id" | "type" | "name"> | null;
  counter: { name: string } | null;
  claims: Claim[];
  allocations: { claimId: string; amount: number; person: string; bill: string }[];
  categories: { category: Category | null; amount: number }[];
  linked: { id: string; description: string } | null;
  related: { id: string; description: string; kind: Kind }[];
  category: Category | null;
  isSplit: boolean;
  splits: { id: string; categoryId: string; amount: number; category: Category }[];
}

export const paymentModes = { UPI: "UPI", CARD: "Card", CASH: "Cash", BANK: "Bank" };

const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export const money = (value: number) => currency.format(value);

export function localDate(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

export function transactionDate(value: string) {
  return new Date(value).toLocaleDateString("en-IN", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
