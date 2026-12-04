import { healthSnapshot } from "@/lib/board-service";

export const dynamic = "force-dynamic";

export function GET() {
  return Response.json(healthSnapshot());
}
