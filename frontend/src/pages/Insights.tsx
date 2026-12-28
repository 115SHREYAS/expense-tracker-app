import { useCallback } from "react";
import { useLocation } from "react-router-dom";
import api from "../lib/api";
import { useResource } from "../lib/useResource";
import { Pending } from "../components/UI";
import Spending, { type Report } from "./Spending";
const load = async (input: object) => (await api.post<Report>("/insights", input)).data;
export default function Insights() {
  const { search } = useLocation();
  const fetchReport = useCallback(
    () => load(search ? Object.fromEntries(new URLSearchParams(search)) : { cycle: "current" }),
    [search],
  );
  const report = useResource(fetchReport);
  return report.data ? (
    <Spending key={search} initial={report.data} load={load} />
  ) : (
    <Pending failed={report.failed} refresh={report.refresh} />
  );
}
