export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PUBLIC_MODELS_URL = "https://api.fal.ai/v1/models";

type CatalogStatus = "available" | "unavailable" | "error";

type PublicModelsHealthResponse = {
  catalog_status: CatalogStatus;
  httpStatus?: number;
  authentication_tested: false;
  account_access_status: "not_tested";
  scope: "public_model_catalog";
  message: string;
};

export async function GET() {
  try {
    const response = await fetch(PUBLIC_MODELS_URL, {
      method: "GET",
      headers: {
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });

    // Drain or cancel body without reading/exposing raw upstream payloads.
    await response.body?.cancel().catch(() => undefined);

    if (response.ok) {
      const payload: PublicModelsHealthResponse = {
        catalog_status: "available",
        httpStatus: response.status,
        authentication_tested: false,
        account_access_status: "not_tested",
        scope: "public_model_catalog",
        message:
          "Public fal model catalog is reachable (unauthenticated). This does not verify authenticated model API access or account status.",
      };
      return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
    }

    const catalogStatus: CatalogStatus =
      response.status === 404 || response.status === 405 || response.status === 501 || response.status === 503
        ? "unavailable"
        : "error";

    const payload: PublicModelsHealthResponse = {
      catalog_status: catalogStatus,
      httpStatus: response.status,
      authentication_tested: false,
      account_access_status: "not_tested",
      scope: "public_model_catalog",
      message: `Public fal model catalog returned HTTP ${response.status}. Public catalog access does not verify authenticated model API access or account status.`,
    };
    return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const isTimeout =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");

    const payload: PublicModelsHealthResponse = {
      catalog_status: "error",
      authentication_tested: false,
      account_access_status: "not_tested",
      scope: "public_model_catalog",
      message: isTimeout
        ? "Public fal model catalog check timed out. Public catalog access does not verify authenticated model API access or account status."
        : "Public fal model catalog check failed due to a network error. Public catalog access does not verify authenticated model API access or account status.",
    };
    return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
  }
}
