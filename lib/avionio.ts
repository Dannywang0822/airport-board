import { parse, type HTMLElement } from "node-html-parser";
import { normalizeClock } from "@/lib/time";

export type RawKind =
  | "scheduled"
  | "estimated"
  | "departed"
  | "landed"
  | "arrived"
  | "cancelled"
  | "delayed"
  | "boarding"
  | "diverted"
  | "unknown"
  | "retimed"
  | "other";

export type TimetableRow = {
  flight: string;
  airline: string;
  counterpart: string;
  counterpartCity: string;
  scheduledClock: string;
  dateText: string;
  rawStatus: string;
  kind: RawKind;
  statusClock: string | null;
  detailPath: string | null;
};

export type TimetablePage = {
  offsetSeconds: number;
  boardDate: string | null;
  rows: TimetableRow[];
  navTs: string | null;
  nextPage: number | null;
  prevPage: number | null;
};

export type PlaceFacts = {
  terminal: string | null;
  gate: string | null;
  belt: string | null;
};

export type FlightFacts = {
  departure: PlaceFacts;
  arrival: PlaceFacts;
};

const KIND_WORDS: Record<string, RawKind> = {
  scheduled: "scheduled",
  estimated: "estimated",
  departed: "departed",
  landed: "landed",
  arrived: "arrived",
  cancelled: "cancelled",
  canceled: "cancelled",
  delayed: "delayed",
  boarding: "boarding",
  diverted: "diverted",
  unknown: "unknown",
  retimed: "retimed",
  rescheduled: "retimed",
};

function clean(value: string | undefined): string {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

function classTokens(node: HTMLElement): string[] {
  return (node.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);
}

export function parseStatusText(raw: string): { kind: RawKind; statusClock: string | null; rawStatus: string } {
  const rawStatus = clean(raw);
  const match = rawStatus.match(/^([A-Za-z]+)(?:\s+(\d{1,2}:\d{2}))?$/);
  if (!match) return { kind: "other", statusClock: null, rawStatus };
  const kind = KIND_WORDS[match[1].toLowerCase()] ?? "other";
  return { kind, statusClock: normalizeClock(match[2]), rawStatus };
}

export function parseTimetable(html: string): TimetablePage {
  const root = parse(html);
  const offsetRaw = root.querySelector("#tt-local-time")?.getAttribute("data-offset");
  const offsetSeconds = Number(offsetRaw);
  const boardDate = root.querySelector("#tt-date")?.getAttribute("data-value") ?? null;
  const rows: TimetableRow[] = [];

  for (const tr of root.querySelectorAll("tr.tt-row")) {
    if (classTokens(tr).includes("tt-child")) continue;
    const airlineCell = tr.querySelector("td.tt-al");
    airlineCell?.querySelector(".tt-child-count")?.remove();
    const flightLink = tr.querySelector("td.tt-f a");
    const flight = clean(flightLink?.text);
    const scheduledClock = normalizeClock(clean(tr.querySelector("td.tt-t")?.text));
    const counterpart = clean(tr.querySelector("td.tt-i")?.text).toUpperCase();
    if (!flight || !scheduledClock || !/^[A-Z]{3}$/.test(counterpart)) continue;
    const status = parseStatusText(clean(tr.querySelector("td.tt-s")?.text));
    const href = flightLink?.getAttribute("href") ?? "";
    rows.push({
      flight,
      airline: clean(airlineCell?.text),
      counterpart,
      counterpartCity: clean(tr.querySelector("td.tt-ap")?.text),
      scheduledClock,
      dateText: clean(tr.querySelector("td.tt-d")?.text),
      rawStatus: status.rawStatus,
      kind: status.kind,
      statusClock: status.statusClock,
      detailPath: href.startsWith("/") ? href.split("?")[0] : null,
    });
  }

  const next = root.querySelector("a.next-flights");
  const prev = root.querySelector("a.prev-flights");
  const navTs = next?.getAttribute("data-ts") || prev?.getAttribute("data-ts") || null;

  return {
    offsetSeconds: Number.isFinite(offsetSeconds) ? offsetSeconds : 28800,
    boardDate: /^\d{4}-\d{2}-\d{2}$/.test(boardDate ?? "") ? boardDate : null,
    rows,
    navTs,
    nextPage: pageNumber(next),
    prevPage: pageNumber(prev),
  };
}

function pageNumber(node: HTMLElement | null): number | null {
  if (!node) return null;
  const value = Number(node.getAttribute("data-page"));
  return Number.isFinite(value) ? value : null;
}

function factValue(value: string): string | null {
  const text = clean(value);
  if (!text || text === "--" || text === "—" || text === "-" || text === "N/A") return null;
  return text;
}

function readPlace(card: HTMLElement): PlaceFacts {
  const facts: PlaceFacts = { terminal: null, gate: null, belt: null };
  for (const block of card.querySelectorAll(".card-footer > div")) {
    const paragraphs = block.querySelectorAll("p");
    const value = factValue(paragraphs[0]?.text ?? "");
    const label = clean(paragraphs[1]?.text).toLowerCase();
    if (label === "terminal") facts.terminal = value;
    if (label === "gate") facts.gate = value;
    if (label === "baggage") facts.belt = value;
  }
  return facts;
}

export function parseFlightFacts(html: string): FlightFacts {
  const root = parse(html);
  const empty = { terminal: null, gate: null, belt: null };
  const facts: FlightFacts = { departure: { ...empty }, arrival: { ...empty } };
  for (const card of root.querySelectorAll(".card.details")) {
    const heading = clean(card.querySelector(".color-grey")?.text).toLowerCase();
    if (heading === "departure") facts.departure = readPlace(card);
    if (heading === "arrival") facts.arrival = readPlace(card);
  }
  return facts;
}
