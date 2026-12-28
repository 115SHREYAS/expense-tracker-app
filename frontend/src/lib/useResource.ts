import { LedgerVersion } from "../context/ledgerDisplay";
import { useContext, useEffect, useState } from "react";

// A changed loader or refresh replaces the previous request, including any late result.
export function useResource<T>(load: () => Promise<T>, { keepOnRefresh = false } = {}) {
  const [revision, setVersion] = useState(0);
  const version = useContext(LedgerVersion) + revision;
  const [result, setResult] = useState<{
    load: typeof load;
    version: number;
    data?: T;
    failed: boolean;
  }>();

  useEffect(() => {
    let active = true;
    load().then(
      data => { if (active) setResult({ load, version, data, failed: false }); },
      () => { if (active) setResult({ load, version, failed: true }); },
    );
    return () => { active = false; };
  }, [load, version]);

  const current = result?.load === load && (result.version === version || (keepOnRefresh && !result.failed))
    ? result
    : undefined;
  return { data: current?.data, failed: current?.failed, refresh: () => setVersion(v => v + 1) };
}
