import { useState } from "react";
import { ChartColumn, ChartSpline } from "lucide-react";
import {
  Area, Bar, CartesianGrid, Cell, ComposedChart, Pie, PieChart, ResponsiveContainer,
  Tooltip, XAxis, YAxis,
} from "recharts";
import { money } from "../lib/finance";
import { CategoryIcon, Dialog } from "./UI";

export interface Breakdown {
  categoryId: string | null;
  categoryName: string;
  categoryIcon: string;
  total: number;
  count: number;
}

export interface TimePoint {
  date: string;
  amount: number;
}

const colors = ["var(--chart)", "#edb058", "#70b3c4", "#ad91c8", "#df8166", "#9ab796"];
const tooltip = {
  background: "var(--surface)", border: "1px solid var(--line)", color: "var(--ink)",
  borderRadius: 10, fontSize: 13, boxShadow: "0 4px 20px #001e171a",
};

function formatTick(value: string) {
  const monthly = value.length === 7;
  return new Date(value + (monthly ? "-01" : "") + "T00:00:00").toLocaleDateString("en-IN", {
    month: "short", day: monthly ? undefined : "numeric",
  });
}

const compactMoney = new Intl.NumberFormat("en-IN", {
  notation: "compact", maximumFractionDigits: 1, style: "currency", currency: "INR",
});

export function SpendingChart({ data }: { data: TimePoint[] }) {
  const [bars, setBars] = useState(false);
  const empty = data.every(item => !item.amount);

  return (
    <section className="panel padded">
      <div className="section-heading">
        <h2>Spending trend</h2>
        <div className="chart-switch" role="group" aria-label="Chart type">
          <button aria-label="Line chart" aria-pressed={!bars} onClick={() => setBars(false)}><ChartSpline size={17} /></button>
          <button aria-label="Bar chart" aria-pressed={bars} onClick={() => setBars(true)}><ChartColumn size={17} /></button>
        </div>
      </div>
      {empty ? <div className="chart-empty">No expenses in this period.</div> :
        <div className="trend-chart">
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 320, height: 186 }}>
            <ComposedChart data={data} margin={{ top: 8, right: 9, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="spending-fill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart)" stopOpacity={0.25} />
                  <stop offset="100%" stopColor="var(--chart)" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--line)" strokeDasharray="4 5" vertical={false} />
              <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={20} tickMargin={12}
                tick={{ fill: "var(--muted)", fontSize: 12 }} tickFormatter={formatTick} />
              <YAxis tickLine={false} axisLine={false} tickMargin={8} width={54}
                tick={{ fill: "var(--muted)", fontSize: 12 }} tickFormatter={value => compactMoney.format(value)} />
              <Tooltip contentStyle={tooltip} cursor={{ stroke: "var(--field-line)", fill: "var(--soft)" }}
                labelFormatter={value => formatTick(String(value))} itemStyle={{ color: "var(--ink)" }}
                formatter={value => [money(Number(value)), "Spent"]} />
              {bars ? <Bar dataKey="amount" fill="var(--chart)" radius={[4, 4, 0, 0]} maxBarSize={38} isAnimationActive={false} />
                : <Area dataKey="amount" type="monotone" fill="url(#spending-fill)" stroke="var(--chart)"
                  strokeWidth={2.5} dot={data.length === 1} activeDot={{ r: 5 }} isAnimationActive={false} />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      }
    </section>
  );
}

export function CategoryChart({ data }: { data: Breakdown[] }) {
  const [details, setDetails] = useState(false);
  const total = data.reduce((sum, item) => sum + item.total, 0);
  const groups = data.length <= colors.length ? data : [
    ...data.slice(0, colors.length - 1),
    { categoryName: "Remaining", total: data.slice(colors.length - 1).reduce((sum, item) => sum + item.total, 0) },
  ];

  return (
    <section className="panel padded">
      <div className="section-heading">
        <h2>By category</h2>
        {total > 0 && <button className="text-button" onClick={() => setDetails(true)}>View details</button>}
      </div>
      {!total ? <div className="chart-empty">Your expense categories will appear here.</div> : (
        <div className="category-chart">
          <div className="donut">
            <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 182, height: 182 }}>
              <PieChart>
                <Pie data={groups} dataKey="total" nameKey="categoryName" innerRadius="73%" outerRadius="100%"
                  stroke="var(--surface)" strokeWidth={2} startAngle={90} endAngle={-270} isAnimationActive={false}>
                  {groups.map((group, index) => <Cell key={group.categoryName} fill={colors[index]} />)}
                </Pie>
                <Tooltip contentStyle={tooltip} itemStyle={{ color: "var(--ink)" }} formatter={value => money(Number(value))} />
              </PieChart>
            </ResponsiveContainer>
            <div className="donut-total"><span>Spent</span><strong className="amount">{money(total)}</strong></div>
          </div>
          <ul>
            {groups.map((group, index) => (
              <li key={group.categoryName}>
                <i style={{ background: colors[index] }} />
                <span>{group.categoryName}</span>
                <span className="amount">{Math.round(group.total / total * 100)}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {details && (
        <Dialog title="Spending by category" busy={false} onClose={() => setDetails(false)}>
          <ul className="recent-list">
            {data.map(item => (
              <li key={item.categoryId || "none"}>
                <CategoryIcon name={item.categoryIcon} />
                <div>
                  <p className="font-semibold">{item.categoryName}</p>
                  <p className="muted text-xs">{item.count} {item.count === 1 ? "transaction" : "transactions"}</p>
                </div>
                <span className="amount">{money(item.total)}</span>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </section>
  );
}
