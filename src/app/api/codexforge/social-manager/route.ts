import { createManagerItem, listManagerItems } from "@/lib/codexforge/social-manager/manager.server";
import { checkRead, failure, requestBody, response } from "@/lib/codexforge/social-manager/http.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    checkRead(request);
    return response(listManagerItems());
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    return response({item:createManagerItem(await requestBody(request))});
  } catch (error) { return failure(error); }
}
