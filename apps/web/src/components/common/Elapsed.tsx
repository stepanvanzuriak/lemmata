import { useEffect, useState } from "react";
import { formatElapsed } from "../../lib/time";

export function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  return <span className="tabular-nums">{formatElapsed(now - since)}</span>;
}
