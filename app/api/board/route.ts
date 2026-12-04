import { getBoard } from "@/lib/board-service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const iata = new URL(request.url).searchParams.get("airport") ?? "CGO";
  if (!/^[A-Za-z]{3}$/.test(iata)) {
    return Response.json({ error: "机场代码需要是三个字母" }, { status: 400 });
  }
  const payload = await getBoard(iata);
  return Response.json(payload, {
    headers: { "Cache-Control": "no-store" },
  });
}
