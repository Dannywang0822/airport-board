import { getBoard } from "@/lib/board-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const iata = url.searchParams.get("airport") ?? "CGO";
  if (!/^[A-Za-z]{3}$/.test(iata)) {
    return Response.json({ error: "机场代码需要是三个字母" }, { status: 400 });
  }
  const force = url.searchParams.get("refresh") === "1";
  const payload = await getBoard(iata, { force });
  const etag = payload.revision ? `"${payload.revision}"` : undefined;
  const headers: Record<string, string> = {
    "Cache-Control": "no-store",
  };
  if (etag) headers.ETag = etag;
  if (!force && etag && request.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers });
  }
  return Response.json(payload, { headers });
}
