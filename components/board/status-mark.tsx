import type { BoardStatus } from "@/lib/types";

export function StatusMark({ status }: { status: BoardStatus }) {
  const common = { viewBox: "0 0 16 16", className: "status-mark", "aria-hidden": true } as const;
  if (status === "ontime") {
    return (
      <svg {...common}>
        <circle cx="8" cy="8" r="3.25" fill="currentColor" />
      </svg>
    );
  }
  if (status === "boarding") {
    return (
      <svg {...common}>
        <path d="M5 3.2v9.6L13 8 5 3.2Z" fill="currentColor" />
      </svg>
    );
  }
  if (status === "delayed" || status === "diverted") {
    return (
      <svg {...common}>
        <path d="M8 2.4 14 13.2H2L8 2.4Z" fill="currentColor" />
      </svg>
    );
  }
  if (status === "cancelled") {
    return (
      <svg {...common}>
        <path d="M3.2 3.2 12.8 12.8M12.8 3.2 3.2 12.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  if (status === "retimed") {
    return (
      <svg {...common}>
        <path d="M8 1.8 14.2 8 8 14.2 1.8 8 8 1.8Z" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="8" cy="8" r="1.7" fill="currentColor" />
    </svg>
  );
}

export function RouteCode({ from, to }: { from: string; to: string }) {
  return (
    <span className="route tabular">
      <span>{from}</span>
      <svg viewBox="0 0 16 16" className="route-arrow" aria-hidden="true">
        <path d="M2 8h10M9.2 4.6 12.8 8 9.2 11.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span>{to}</span>
    </span>
  );
}

export function TimeValue({ clock, zone }: { clock: string | null; zone: string }) {
  if (!clock) return <span className="tabular secondary">—</span>;
  return (
    <span className="tabular time-cell">
      {clock}
      <span className="zone">{zone}</span>
    </span>
  );
}
