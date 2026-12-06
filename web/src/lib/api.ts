export function workspaceId(): string {
  let id = localStorage.getItem('cora_ws')
  if (!id) { id = crypto.randomUUID(); localStorage.setItem('cora_ws', id) }
  return id
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

export function friendly(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'BUSY') return 'All demo lines are busy right now. Please try again in a minute.'
    if (e.code === 'RATE_LIMIT') return 'You have reached the hourly demo call limit. Please come back a little later.'
    return e.message || `Request failed (${e.status})`
  }
  return e instanceof Error ? e.message : 'Something went wrong'
}

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response
  try {
    r = await fetch(path, {
      method,
      headers: { 'x-workspace': workspaceId(), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch { throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Is it running?') }
  const text = await r.text()
  let data: any = null
  try { data = text ? JSON.parse(text) : null } catch { /* non-json */ }
  if (!r.ok) throw new ApiError(r.status, data?.error?.code ?? 'ERROR', data?.error?.message ?? `HTTP ${r.status}`)
  return data as T
}
export const api = {
  get: <T,>(p: string) => req<T>('GET', p),
  post: <T,>(p: string, b?: unknown) => req<T>('POST', p, b ?? {}),
  put: <T,>(p: string, b: unknown) => req<T>('PUT', p, b),
  del: <T,>(p: string) => req<T>('DELETE', p),
}

export function wsUrl(path: string): string {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${location.host}${path}?workspace=${encodeURIComponent(workspaceId())}`
}
