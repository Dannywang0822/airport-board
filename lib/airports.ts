import airportData from "@/data/airports.json";
import type { AirportRecord } from "@/lib/types";

export const AIRPORTS = airportData as AirportRecord[];

const byIata = new Map(AIRPORTS.map((airport) => [airport.iata, airport]));

export const DEFAULT_AIRPORT = "CGO";

export function findAirport(iata: string | null | undefined): AirportRecord | null {
  if (!iata) return null;
  return byIata.get(iata.trim().toUpperCase()) ?? null;
}

export function shortAirportName(airport: AirportRecord): string {
  return airport.statName.replace("/", "");
}

export function counterpartName(iata: string, cityFromSource: string): string {
  const known = findAirport(iata);
  if (known) return shortAirportName(known);
  const city = cityFromSource.trim();
  return city || iata;
}
