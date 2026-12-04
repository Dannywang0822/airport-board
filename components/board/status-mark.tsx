import type { BoardStatus } from "@/lib/types";

const MARK: Record<BoardStatus, string> = {
  ontime: "●",
  boarding: "▶",
  delayed: "▲",
  cancelled: "×",
  retimed: "◆",
  diverted: "↪",
  unknown: "·",
};

export function StatusMark({ status }: { status: BoardStatus }) {
  return (
    <span className="status-glyph" aria-hidden="true">
      {MARK[status]}
    </span>
  );
}

export function RouteText({
  airport,
  counterpart,
  counterpartName,
  direction,
}: {
  airport: string;
  counterpart: string;
  counterpartName: string;
  direction: "departures" | "arrivals";
}) {
  const line =
    direction === "departures"
      ? `${airport} → ${counterpart} ${counterpartName}`
      : `${counterpart} → ${airport} ${counterpartName}`;
  return <span className="route tabular">{line}</span>;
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
