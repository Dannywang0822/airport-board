import airportData from "@/data/airports.json";
import verifiedPlaces from "@/data/verified-place-names.json";
import type { AirportRecord } from "@/lib/types";

export const AIRPORTS = airportData as AirportRecord[];

const byIata = new Map(AIRPORTS.map((airport) => [airport.iata, airport]));
const verifiedNames = verifiedPlaces as Record<string, string>;

export const DEFAULT_AIRPORT = "CGO";

export function findAirport(iata: string | null | undefined): AirportRecord | null {
  if (!iata) return null;
  return byIata.get(iata.trim().toUpperCase()) ?? null;
}

export function shortAirportName(airport: AirportRecord): string {
  return airport.statName.replace("/", "");
}

function codeOf(iata: string): string {
  return iata.trim().toUpperCase();
}

/** Chinese short name from the airport list, or from the approved page when that name was checked. */
export function chineseAirportName(iata: string): string | null {
  const code = codeOf(iata);
  const known = findAirport(code);
  if (known) return shortAirportName(known);
  return verifiedNames[code] ?? null;
}

/** Filter and search style: 郑州新郑 CGO */
export function airportOptionLabel(iata: string): string {
  const code = codeOf(iata);
  const name = chineseAirportName(code);
  return name ? `${name} ${code}` : code;
}

/** Sentence style: 郑州新郑（CGO） */
export function airportProseLabel(iata: string): string {
  const code = codeOf(iata);
  const name = chineseAirportName(code);
  return name ? `${name}（${code}）` : code;
}

/** Route style: CGO 郑州新郑 */
export function airportRouteLabel(iata: string): string {
  const code = codeOf(iata);
  const name = chineseAirportName(code);
  return name ? `${code} ${name}` : code;
}

export function airportRouteLine(origin: string, destination: string): string {
  return `${airportRouteLabel(origin)} → ${airportRouteLabel(destination)}`;
}

export function counterpartName(iata: string): string {
  return chineseAirportName(iata) ?? "";
}
