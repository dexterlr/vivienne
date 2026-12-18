import { homeAiStatusResponse } from "@/lib/codexforge/home-ai-status/endpoint.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: Request) { return homeAiStatusResponse(request); }
