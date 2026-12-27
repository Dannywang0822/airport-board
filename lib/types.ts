export type Direction = "departures" | "arrivals";

export type BoardDayKey = "yesterday" | "today" | "tomorrow";

export type StatusFilter =
  | "all"
  | "ontime"
  | "boarding"
  | "delayed"
  | "cancelled"
  | "retimed"
  | "diverted"
  | "unknown";

export type BoardStatus =
  | "ontime"
  | "boarding"
  | "delayed"
  | "cancelled"
  | "retimed"
  | "diverted"
  | "unknown";

export type Flight = {
  id: string;
  flight: string;
  airline: string;
  origin: string;
  destination: string;
  counterpart: string;
  counterpartName: string;
  scheduledAt: string;
  localDate: string;
  scheduledLabel: string;
  estimatedLabel: string | null;
  actualLabel: string | null;
  zoneLabel: string;
  gate: string | null;
  belt: string | null;
  terminal: string | null;
  detailPath: string | null;
  status: BoardStatus;
  statusLabel: string;
  mark: string;
  delayed: boolean;
  cancelled: boolean;
};

export type BoardDaySlice = {
  date: string;
  departures: Flight[];
  arrivals: Flight[];
};

export type BoardPayload = {
  airport: {
    iata: string;
    name: string;
    province: string;
  };
  zoneLabel: string;
  offsetSeconds: number;
  fetchedAt: string;
  stale: boolean;
  partial: boolean;
  error: string | null;
  source: string;
  dates: {
    yesterday: string;
    today: string;
    tomorrow: string;
  };
  days: {
    yesterday: BoardDaySlice;
    today: BoardDaySlice;
    tomorrow: BoardDaySlice;
  };
  departures: Flight[];
  arrivals: Flight[];
  revision?: string;
  refreshSeconds?: number;
  forceCooldownSeconds?: number;
  nextRefreshAt?: string | null;
  refreshing?: boolean;
  refreshLimited?: boolean;
};

export type AirportRecord = {
  iata: string;
  icao: string | null;
  name: string;
  statName: string;
  province: string;
  english: string | null;
};
