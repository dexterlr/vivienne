import { actOnManagerItem, editManagerItem, getManagerItem } from "@/lib/codexforge/social-manager/manager.server";
import { checkRead, failure, requestBody, response, type ManagerContext } from "@/lib/codexforge/social-manager/http.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: ManagerContext) {
  try {
    checkRead(request);
    return response({item:getManagerItem((await context.params).id)});
  } catch (error) { return failure(error); }
}

export async function PATCH(request: Request, context: ManagerContext) {
  try {
    const body = await requestBody(request);
    return response({item:editManagerItem((await context.params).id,body)});
  } catch (error) { return failure(error); }
}

export async function POST(request: Request, context: ManagerContext) {
  try {
    const body = await requestBody(request);
    return response({item:actOnManagerItem((await context.params).id,body)});
  } catch (error) { return failure(error); }
}
