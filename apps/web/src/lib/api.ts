const BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:4000'

// Kept in one place so AuthContext and apiClient never drift on the key name.
export const AUTH_TOKEN_STORAGE_KEY = 'bakeryops_token'

// Generous enough for a cold Railway container, short enough that a wedged
// endpoint surfaces as an error instead of a permanently frozen button.
const REQUEST_TIMEOUT_MS = 30_000

interface ApiFieldError {
  field: string
  message: string
}

// Carries the HTTP status so callers can tell "the server rejected you" from
// "the request never landed". AuthContext needs that distinction: a 401 means
// the token is genuinely dead and should be discarded, whereas an offline blip
// must NOT throw away a valid 7-day session. `status` is 0 for a transport
// failure (offline, DNS, CORS) where there is no response at all.
export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

async function extractErrorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string; errors?: ApiFieldError[] }
    if (typeof body.error === 'string') {
      return body.error
    }
    if (Array.isArray(body.errors) && body.errors.length > 0) {
      return body.errors.map((e) => `${e.field}: ${e.message}`).join(', ')
    }
  } catch {
    // Body wasn't JSON (or was empty) — fall through to the generic message.
  }
  return res.statusText || `Request failed with status ${res.status}`
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem(AUTH_TOKEN_STORAGE_KEY)
  const headers = new Headers(options.headers)
  headers.set('Content-Type', 'application/json')
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  // get/post/patch/delete below all funnel through this one function, so
  // catching here — rather than duplicating the same try/catch in each of
  // the four public methods — covers all of them from a single choke
  // point. A network failure (server down, no connection, CORS rejection)
  // surfaces from the browser as a generic TypeError, not a normal HTTP
  // error response, so it needs its own catch rather than the !res.ok
  // branch below.
  // Nothing may hang the UI indefinitely. A server endpoint that accepted a
  // request and then never responded (a real incident: the assign endpoint
  // blocked on an unreachable Redis) left buttons stuck on "Assigning…"
  // forever, because `await fetch(...)` simply never settled. A bounded request
  // turns that into a normal, recoverable error the caller already handles.
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  let res: Response
  try {
    res = await fetch(`${BASE_URL}${path}`, { ...options, headers, signal: controller.signal })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new ApiError(
        `The server took too long to respond (over ${REQUEST_TIMEOUT_MS / 1000}s). It may still have saved your change — refresh to check.`,
        0,
      )
    }
    if (error instanceof TypeError && error.message === 'Failed to fetch') {
      throw new ApiError('Unable to connect. Please check your connection and try again.', 0)
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }

  if (!res.ok) {
    throw new ApiError(await extractErrorMessage(res), res.status)
  }

  if (res.status === 204) {
    return undefined as T
  }
  return (await res.json()) as T
}

export const apiClient = {
  get: <T>(path: string): Promise<T> => request<T>(path, { method: 'GET' }),
  post: <T>(path: string, body: unknown): Promise<T> =>
    request<T>(path, { method: 'POST', body: JSON.stringify(body) }),
  patch: <T>(path: string, body: unknown): Promise<T> =>
    request<T>(path, { method: 'PATCH', body: JSON.stringify(body) }),
  delete: <T>(path: string): Promise<T> => request<T>(path, { method: 'DELETE' }),
}
