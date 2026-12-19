import { useEffect, useId, useRef, type ReactNode } from "react";
import {
  BookOpen, BriefcaseBusiness, CarFront, CircleAlert, CreditCard, Film, Heart, House,
  LoaderCircle, Repeat2, ShoppingBag, ShoppingCart, Split, Tag, TrendingUp, Utensils, X, Zap,
  type LucideIcon,
} from "lucide-react";

const icons: Record<string, LucideIcon> = {
  utensils: Utensils, car: CarFront, "shopping-bag": ShoppingBag, film: Film, zap: Zap,
  heart: Heart, book: BookOpen, "shopping-cart": ShoppingCart, home: House,
  briefcase: BriefcaseBusiness, "trending-up": TrendingUp, repeat: Repeat2, "credit-card": CreditCard, split: Split,
};

export function CategoryIcon({ name }: { name?: string }) {
  const Icon = icons[name ?? ""] ?? Tag;
  return <span className="category-icon" data-icon={name}><Icon size={17} /></span>;
}

export function Brand() {
  return <span className="brand"><img width="38" height="38" src="/mark.svg" alt="" />Expense Tracker</span>;
}

export function Notice({ children }: { children: ReactNode }) {
  return <div role="alert" className="notice"><CircleAlert size={17} />{children}</div>;
}

export function Pending({ failed, refresh }: { failed?: boolean; refresh?: () => void }) {
  return <div className="pending" role="status">
    {failed ? <>Couldn't load this data. <button className="text-button" onClick={refresh}>Try again</button></>
      : <><LoaderCircle size={24} className="animate-spin" /><span className="sr-only">Loading</span></>}
  </div>;
}

export function Dialog({ title, children, onClose, busy }: {
  title: string; children: ReactNode; onClose: () => void; busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} aria-labelledby={id} className="dialog"
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
      <div className="flex items-center justify-between gap-4 mb-5">
        <h2 id={id}>{title}</h2>
        <button type="button" className="icon-button" aria-label="Close" disabled={busy} onClick={onClose}><X size={19} /></button>
      </div>
      {children}
    </dialog>
  );
}

export function Progress({ value }: { value: number }) {
  return <div className="progress-track" aria-hidden="true">
    <div style={{ width: Math.min(100, value) + "%" }} />
  </div>;
}
