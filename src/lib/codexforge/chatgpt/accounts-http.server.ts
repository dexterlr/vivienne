import "server-only";

import { NextResponse } from "next/server";
import {
  PrivateAlphaHttpError,
  assertPrivateAlphaLoopbackRequest,
} from "@/lib/codexforge/private-alpha/private-alpha-http.server";
import {
  CHATGPT_ACCOUNT_CALLBACK_PATH,
} from "./accounts.types";
import { ChatGPTAccountsError } from "./accounts.server";

export const CHATGPT_ACCOUNTS_RESPONSE_HEADERS = {
  "Cache-Control": "no-store, private",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
} as const;

export function assertChatGPTAccountsRequest(
  request: Request,
  mode: "read" | "write" | "callback",
  listenerAddressesForTesting?: readonly string[]
): Readonly<{ origin: string; callbackUrl: string }> {
  const authority = assertPrivateAlphaLoopbackRequest(
    request,
    mode === "write",
    listenerAddressesForTesting
  );
  const origin = `${authority.protocol}//${authority.host}`;
  const callbackOrigin = new URL(origin);
  callbackOrigin.hostname = "127.0.0.1";
  if (mode === "read") {
    const fetchSite = request.headers.get("Sec-Fetch-Site");
    const suppliedOrigin = request.headers.get("Origin");
    if (
      (fetchSite && fetchSite !== "same-origin") ||
      (suppliedOrigin && suppliedOrigin !== origin)
    ) {
      throw new PrivateAlphaHttpError(
        403,
        "ChatGPT account settings require this exact local Vivienne origin."
      );
    }
  }
  return {
    origin,
    callbackUrl: new URL(CHATGPT_ACCOUNT_CALLBACK_PATH, callbackOrigin).href,
  };
}

export function chatGPTAccountsJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: CHATGPT_ACCOUNTS_RESPONSE_HEADERS,
  });
}

export function chatGPTAccountsFailure(error: unknown): NextResponse {
  if (error instanceof ChatGPTAccountsError) {
    return chatGPTAccountsJson(
      {
        ok: false,
        error: { code: error.code, message: error.safeMessage },
      },
      error.status
    );
  }
  if (error instanceof PrivateAlphaHttpError) {
    const status = error.status === 403 ? 403 : error.status >= 500 ? 503 : 404;
    return chatGPTAccountsJson(
      {
        ok: false,
        error: {
          code: status === 403 ? "origin_forbidden" : "request_forbidden",
          message: "ChatGPT account settings rejected this local request.",
        },
      },
      status
    );
  }
  return chatGPTAccountsJson(
    {
      ok: false,
      error: {
        code: "account_operation_failed",
        message: "ChatGPT account settings failed safely.",
      },
    },
    503
  );
}
