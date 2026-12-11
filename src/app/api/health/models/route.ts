import { NextRequest } from "next/server";
import { getProviderSelection, ProviderConfigError } from "@/lib/agent-provider";
import { isLiveFalDisabledForTest } from "@/lib/fal-agent";
import {
  isLiveAccessAuthConfigured,
  verifyRequestLiveSessionWithRevocation,
} from "@/lib/live-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PublicModelsHealthResponse = {
  catalog_status: "demo_mode" | "reachable" | "error";
  authentication_tested: false;
  account_access_status: "disabled_demo_mode" | "unverified_public_catalog_only";
  scope: "local_demo_catalog" | "public_catalog_only";
  status_code?: number;
  message: string;
};

export async function GET(request: NextRequest) {
  try {
    const selection = getProviderSelection();
    if (selection.mode === "mock") {
      const payload: PublicModelsHealthResponse = {
        catalog_status: "demo_mode",
        authentication_tested: false,
        account_access_status: "disabled_demo_mode",
        scope: "local_demo_catalog",
        message:
          "Demo Mode — Simulated Generation active. External fal model catalog requests are disabled.",
      };
      return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
    }
  } catch (err) {
    const message =
      err instanceof ProviderConfigError
        ? err.message
        : err instanceof Error
          ? err.message
          : "Invalid provider configuration.";
    return Response.json(
      {
        catalog_status: "error",
        authentication_tested: false,
        account_access_status: "unverified_public_catalog_only",
        scope: "public_catalog_only",
        message,
      } satisfies PublicModelsHealthResponse,
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (!isLiveAccessAuthConfigured()) {
    return Response.json(
      {
        catalog_status: "error",
        authentication_tested: false,
        account_access_status: "unverified_public_catalog_only",
        scope: "public_catalog_only",
        message: "Live Mode access authentication is not configured on the server.",
      } satisfies PublicModelsHealthResponse,
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const session = await verifyRequestLiveSessionWithRevocation(request);
  if (!session.valid) {
    const status = session.reason === "revocation_unavailable" ? 503 : 401;
    return Response.json(
      {
        catalog_status: "error",
        authentication_tested: false,
        account_access_status: "unverified_public_catalog_only",
        scope: "public_catalog_only",
        message:
          status === 503
            ? "Session verification store is unavailable."
            : "Unlock Live Mode with the access password to check live model catalog reachability.",
      } satisfies PublicModelsHealthResponse,
      { status, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (isLiveFalDisabledForTest()) {
    return Response.json(
      {
        catalog_status: "error",
        authentication_tested: false,
        account_access_status: "unverified_public_catalog_only",
        scope: "public_catalog_only",
        message: "External fal model catalog requests are disabled during automated tests.",
      } satisfies PublicModelsHealthResponse,
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const res = await fetch("https://api.fal.ai/v1/models", {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      return Response.json(
        {
          catalog_status: "error",
          authentication_tested: false,
          account_access_status: "unverified_public_catalog_only",
          scope: "public_catalog_only",
          status_code: res.status,
          message: `Public fal model catalog returned HTTP ${res.status}.`,
        } satisfies PublicModelsHealthResponse,
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }

    return Response.json(
      {
        catalog_status: "reachable",
        authentication_tested: false,
        account_access_status: "unverified_public_catalog_only",
        scope: "public_catalog_only",
        status_code: res.status,
        message:
          "Public fal model catalog reachable. Key permissions and billing are only verified when running a live generation.",
      } satisfies PublicModelsHealthResponse,
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return Response.json(
      {
        catalog_status: "error",
        authentication_tested: false,
        account_access_status: "unverified_public_catalog_only",
        scope: "public_catalog_only",
        message:
          err instanceof Error
            ? err.message
            : "Failed to reach public fal model catalog.",
      } satisfies PublicModelsHealthResponse,
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}
