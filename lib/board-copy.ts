import type { Direction, StatusFilter } from "@/lib/types";
import { statusFilterLabel } from "@/lib/flights";

export function emptySelectionMessage(input: {
  airportName: string;
  airport: string;
  direction: Direction;
  status: StatusFilter;
  peer: string;
  peerName: string;
}): string {
  const flow = input.direction === "departures" ? "出发" : "到达";
  const way = input.direction === "departures" ? "前往" : "来自";
  const place = `${input.airportName}（${input.airport}）`;
  if (input.peer !== "all" && input.status === "all") {
    return `${place}当前没有剩余${way}${input.peerName}（${input.peer}）的航班。`;
  }
  if (input.peer !== "all") {
    const label = statusFilterLabel(input.status);
    return `${place}${way}${input.peerName}（${input.peer}）的剩余航班里，没有状态为「${label}」的记录。`;
  }
  if (input.status === "all") {
    return `${place}当前没有剩余${flow}航班。`;
  }
  return `当前没有状态为「${statusFilterLabel(input.status)}」的剩余${flow}航班。`;
}
