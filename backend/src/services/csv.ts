import { dateKey, view, type Entry } from "./domain";
function csv(value: string) {
  return '"' + value.replace(/^[=+@\-\t\r]/, "'$&").replace(/"/g, '""') + '"';
}
export function exportCsv(rows: Entry[], personal: boolean, category?: unknown) {
  const header = personal
    ? "Date,Description,Category,Personal amount,Event ID"
    : "Date,Description,Amount,Type,Payment Mode,Category,Source,Account,Treatment,Reference,Personal amount,App";
  const body = rows.flatMap((row) => {
    const t = view(row);
    const start = [dateKey(t.date), csv(t.description)];
    if (personal)
      return t.categories
        .filter((c) => !category || c.category?.id === category)
        .map((c) => [...start, csv(c.category?.name ?? "Uncategorized"), c.amount.toFixed(2), t.id].join(","));
    return [
      [
        ...start,
        t.amount.toFixed(2),
        t.type,
        t.paymentMode,
        csv(
          t.isSplit ? t.splits.map((s) => s.category.name).join("; ") : (t.category?.name ?? "Uncategorized"),
        ),
        t.source,
        csv(t.account?.name ?? ""),
        t.kind,
        csv(t.reference ?? ""),
        t.personalAmount.toFixed(2),
        csv(t.app ?? ""),
      ].join(","),
    ];
  });
  return [header, ...body].join("\r\n");
}
