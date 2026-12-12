import { StorageApiError, isAuthApiError, isAuthRetryableFetchError } from "@supabase/supabase-js";

// One error type for real and mock APIs, so screens and the sync engine branch on `kind`
// and show their own words (crew: Filipino strings; dashboard: English). `message` is
// developer detail only, never shown to crews as-is.
export type ApiErrorKind =
  | "bad_credentials" // wrong code/email or PIN/password
  | "network" // no signal or the request never reached the server: retry later
  | "session_expired" // no session or an expired one: sign in again
  | "forbidden" // signed in, but this account may not do this
  | "already_exists" // e.g. the photo was uploaded on an earlier try
  | "invalid_response" // the server answered with a shape we don't expect
  | "server"; // anything else the server refused

export class ApiError extends Error {
  readonly kind: ApiErrorKind;

  constructor(kind: ApiErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ApiError";
    this.kind = kind;
  }
}

export function isApiError(error: unknown, kind?: ApiErrorKind): error is ApiError {
  return error instanceof ApiError && (kind === undefined || error.kind === kind);
}

/** For PostgREST (table and rpc) errors; `status` is the HTTP status, 0 when fetch itself failed. */
export function fromPostgrest(
  context: string,
  error: { message: string; code?: string },
  status: number,
): ApiError {
  const detail = `${context}: ${error.message}${error.code ? ` (${error.code})` : ""}`;
  if (status === 0) return new ApiError("network", detail, { cause: error });
  if (status === 401 || error.code === "PGRST301" || error.code === "PGRST303") {
    return new ApiError("session_expired", detail, { cause: error });
  }
  // 42501: RLS or grant refused; get_crew_route raises 'not a crew account'
  if (status === 403 || error.code === "42501" || /not a crew account/.test(error.message)) {
    return new ApiError("forbidden", detail, { cause: error });
  }
  return new ApiError("server", detail, { cause: error });
}

export function fromAuth(context: string, error: unknown): ApiError {
  const message = error instanceof Error ? error.message : String(error);
  const detail = `${context}: ${message}`;
  if (isAuthRetryableFetchError(error)) return new ApiError("network", detail, { cause: error });
  if (isAuthApiError(error) && error.status === 400) {
    return new ApiError("bad_credentials", detail, { cause: error });
  }
  return new ApiError("server", detail, { cause: error });
}

export function fromStorage(context: string, error: unknown): ApiError {
  const message = error instanceof Error ? error.message : String(error);
  const detail = `${context}: ${message}`;
  if (!(error instanceof StorageApiError)) return new ApiError("network", detail, { cause: error });
  if (error.status === 409 || error.statusCode === "409" || error.code === "ResourceAlreadyExists") {
    return new ApiError("already_exists", detail, { cause: error });
  }
  if (error.status === 401) return new ApiError("session_expired", detail, { cause: error });
  // Storage answers a refused policy with 400 "new row violates row-level security policy"
  if (error.status === 403 || /row-level security/i.test(error.message)) {
    return new ApiError("forbidden", detail, { cause: error });
  }
  return new ApiError("server", detail, { cause: error });
}
