import "server-only";
import { assertChatGPTAccountsRequest } from "../chatgpt/accounts-http.server";
import { PrivateAlphaHttpError } from "../private-alpha/private-alpha-http.server";
import { createHomeAiStatusReader } from "./status.server";
import type { HomeAiStatus } from "./types";

const readStatus = createHomeAiStatusReader({
  fetcher: (url, init) => fetch(url, init), now: Date.now,
  account: async () => ({ name: "ChatGPT", status: "disconnected", detail: "Online accounts are off in the local edition." }),
  claude: () => false,
  groq: () => false,
});
const headers = { "Cache-Control": "private, no-store", "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };

export async function homeAiStatusResponse(request: Request, read: () => Promise<HomeAiStatus> = readStatus, listeners?: readonly string[]) {
  try {
    assertChatGPTAccountsRequest(request, "read", listeners);
    if (new URL(request.url).search) throw new PrivateAlphaHttpError(400, "Unexpected query.");
    return Response.json(await read(), { headers });
  } catch (error) {
    const status = error instanceof PrivateAlphaHttpError ? error.status : 503;
    return Response.json({ ok: false, error: status === 503 ? "Status unavailable." : "Local status request rejected." }, { status, headers });
  }
}
