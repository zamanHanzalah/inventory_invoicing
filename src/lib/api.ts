export type ApiErrorPayload = {
  code: string;
  message: string;
  field?: string;
  fields?: Record<string, string>;
};

export class ApiError extends Error {
  status: number;
  code: string;
  field?: string;
  fields?: Record<string, string>;

  constructor(status: number, payload: ApiErrorPayload) {
    super(payload.message);
    this.name = "ApiError";
    this.status = status;
    this.code = payload.code;
    this.field = payload.field;
    this.fields = payload.fields;
  }
}

/** Thin fetch wrapper: prefixes /api, parses JSON, and throws ApiError with field details. */
export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    credentials: "same-origin",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });

  const raw = await response.text();
  let data: unknown = null;
  if (raw.length > 0) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const payload =
      (data as { error?: ApiErrorPayload } | null)?.error ??
      ({
        code: "REQUEST_FAILED",
        message: `Request failed with status ${response.status}.`,
      } as ApiErrorPayload);

    // A 401 outside the auth endpoints means the session expired or was revoked.
    if (response.status === 401 && !path.startsWith("/auth/")) {
      window.dispatchEvent(new Event("auth:unauthorized"));
    }

    throw new ApiError(response.status, payload);
  }

  return data as T;
}
