const baseUrl = (import.meta.env.VITE_API_BASE_URL?.trim()
  || (import.meta.env.DEV ? 'http://localhost:5000' : '/api')).replace(/\/+$/, '')

export class ApiError extends Error {
  readonly status: number | null

  constructor(status: number | null, message: string) {
    super(message)
    this.status = status
  }
}

export async function request<T>(
  path: string,
  options: { method?: 'GET' | 'POST' | 'PATCH'; body?: object; token?: string; signal?: AbortSignal } = {},
): Promise<T> {
  const { method = 'GET', body, token, signal } = options
  const headers = new Headers({ Accept: 'application/json' })
  if (body) headers.set('Content-Type', 'application/json')
  if (token) headers.set('Authorization', `Bearer ${token}`)

  let response: Response
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body && JSON.stringify(body),
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ApiError(null, 'Could not reach the API. Check your connection and try again.')
  }

  const data = await response.json().catch((error: unknown) => {
    if (signal?.aborted) throw error
    return null
  })
  if (!response.ok) {
    const message = typeof data?.message === 'string' ? data.message : 'The request failed.'
    throw new ApiError(response.status, message)
  }
  if (data === null) throw new ApiError(response.status, 'The API returned an invalid response.')
  return data as T
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Try again.'
}
