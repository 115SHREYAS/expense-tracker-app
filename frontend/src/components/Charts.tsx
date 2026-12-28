import { useState } from "react";
import { ChartColumn, ChartLine } from "lucide-react";
import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useAmounts } from "../context/ledgerDisplay";
import { Link } from "react-router-dom";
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
  range?: string;
  amount: number;
}

const colors = ["var(--chart)", "#f1c179", "#b1b8cf", "#76809b", "#c47a60", "#7a665b"];
const tooltip = {
  background: "var(--surface)",
  border: "1px solid var(--line)",
  color: "var(--ink)",
  borderRadius: 7,
  fontSize: 13,
  boxShadow: "0 4px 20px #0002",
};

function formatTick(value: string) {
  const monthly = value.length === 7;
  return new Date(value + (monthly ? "-01" : "") + "T00:00:00").toLocaleDateString("en-IN", {
    month: "short",
    day: monthly ? undefined : "numeric",
  });
}

export function SpendingChart({ data, balance }: { data: TimePoint[]; balance: number }) {
  const { money, hidden } = useAmounts();
  const [bars, setBars] = useState(true);
  const empty = data.every((item) => !item.amount);
  const label = data[0]?.date.length === 7 ? "Monthly spending" : "Daily spending";

  return (
    <div className="trend">
      <div className="trend-heading">
        <div>
          <h2>My spending</h2>
          <div className="net">{money(balance)}</div>
        </div>
        {!empty && !hidden && (
          <div className="chart-options">
            <span>{label}</span>
            <div className="chart-switch" role="group" aria-label="Chart type">
              <button
                aria-label="Line chart"
                title="Line chart"
                aria-pressed={!bars}
                onClick={() => setBars(false)}
              >
                <ChartLine size={16} />
              </button>
              <button
                aria-label="Bar chart"
                title="Bar chart"
                aria-pressed={bars}
                onClick={() => setBars(true)}
              >
                <ChartColumn size={16} />
              </button>
            </div>
          </div>
        )}
      </div>
      {hidden ? (
        <div className="trend-chart chart-empty">Amounts hidden</div>
      ) : empty ? (
        <div className="trend-chart chart-empty">No expenses in this period.</div>
      ) : (
        <div className="trend-chart" role="group" aria-label={label + " in rupees"}>
          <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 320, height: 186 }}>
            <ComposedChart data={data} margin={{ top: 7, right: 4, left: 3, bottom: 1 }}>
              <defs>
                <linearGradient id="spending-fill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart)" stopOpacity={0.32} />
                  <stop offset="100%" stopColor="var(--chart)" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--line)" vertical={false} />
              <XAxis
                dataKey="date"
                tickLine={false}
                axisLine={false}
                minTickGap={48}
                tickMargin={12}
                interval="preserveStartEnd"
                tick={{ fill: "var(--muted)", fontSize: 12 }}
                tickFormatter={formatTick}
              />
              <YAxis hide tickCount={4} />
              <Tooltip
                contentStyle={tooltip}
                cursor={{ stroke: "var(--field-line)", fill: "var(--soft)" }}
                labelFormatter={(value) =>
                  data.find((d) => d.date === value)?.range ?? formatTick(String(value))
                }
                itemStyle={{ color: "var(--ink)" }}
                formatter={(value) => [money(Number(value)), "Spent"]}
              />
              {bars ? (
                <Bar
                  dataKey="amount"
                  fill="var(--chart)"
                  radius={[2, 2, 0, 0]}
                  maxBarSize={38}
                  isAnimationActive={false}
                />
              ) : (
                <Area
                  dataKey="amount"
                  type="linear"
                  fill="url(#spending-fill)"
                  stroke="var(--chart)"
                  strokeWidth={2.6}
                  dot={data.length === 1}
                  activeDot={{ r: 4 }}
                  isAnimationActive={false}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

export function CategoryChart({ data, query }: { data: Breakdown[]; query: string }) {
  const { money, hidden } = useAmounts();
  const [details, setDetails] = useState(false);
  if (hidden)
    return (
      <section className="category-overview">
        <h2>By category</h2>
        <p className="muted">Amounts hidden</p>
      </section>
    );
  const total = data.reduce((sum, item) => sum + item.total, 0);
  if (data.some((c) => c.total < 0))
    return (
      <section className="category-overview">
        <h2>By category</h2>
        {data.map((c) => (
          <div className="schedule-row" key={c.categoryId ?? "none"}>
            {c.categoryName}
            <span className="amount ml-auto">{money(c.total)}</span>
          </div>
        ))}
      </section>
    );
  const groups =
    data.length <= colors.length
      ? data
      : [
          ...data.slice(0, colors.length - 1),
          {
            categoryName: "Remaining",
            total: data.slice(colors.length - 1).reduce((sum, item) => sum + item.total, 0),
          },
        ];

  return (
    <section className="category-overview">
      <div className="section-heading">
        <h2>By category</h2>
        {total > 0 && (
          <button className="text-button" onClick={() => setDetails(true)}>
            View details
          </button>
        )}
      </div>
      {!total ? (
        <div className="chart-empty">Your expense categories will appear here.</div>
      ) : (
        <div className="category-chart">
          <div className="donut">
            <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 182, height: 182 }}>
              <PieChart>
                <Pie
                  data={groups}
                  dataKey="total"
                  nameKey="categoryName"
                  innerRadius="73%"
                  outerRadius="100%"
                  stroke="var(--canvas)"
                  strokeWidth={3}
                  startAngle={90}
                  endAngle={-270}
                  isAnimationActive={false}
                >
                  {groups.map((group, index) => (
                    <Cell key={group.categoryName} fill={colors[index]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={tooltip}
                  itemStyle={{ color: "var(--ink)" }}
                  formatter={(value) => money(Number(value))}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="donut-total">
              <span>Spent</span>
              <strong className="amount">{money(total)}</strong>
            </div>
          </div>
          <ul>
            {groups.map((group, index) => (
              <li key={group.categoryName}>
                <i style={{ background: colors[index] }} />
                <span>{group.categoryName}</span>
                <span className="amount">{Math.round((group.total / total) * 100)}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {details && (
        <Dialog title="Spending by category" busy={false} onClose={() => setDetails(false)}>
          <ul className="recent-list">
            {data.map((item) => (
              <li key={item.categoryId || "none"}>
                <CategoryIcon name={item.categoryIcon} />
                <div>
                  <Link
                    className="text-button"
                    to={
                      "/transactions?" +
                      query +
                      (item.categoryId
                        ? "&scope=spending&category=" + encodeURIComponent(item.categoryId)
                        : "&scope=uncategorized")
                    }
                  >
                    {item.categoryName}
                  </Link>
                  <p className="muted text-xs">
                    {item.count} {item.count === 1 ? "transaction" : "transactions"}
                  </p>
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
