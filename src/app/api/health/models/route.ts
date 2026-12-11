import { getProviderSelection, ProviderConfigError } from "@/lib/agent-provider";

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

export async function GET() {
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
