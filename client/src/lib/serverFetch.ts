/**
 * `fetch` for our own server when the caller needs the raw response.
 *
 * It sends the saved login key as well as the cookie. A plain `fetch` has only
 * the cookie, so once the cookie was gone the app still looked signed in while
 * voice clones, takes, stems and song renders were refused.
 */
export function serverFetch(path: `/api/${string}`, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  const token = localStorage.getItem('authToken')
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', token.startsWith('Bearer ') ? token : `Bearer ${token}`)
  }
  return fetch(path, { credentials: 'include', ...init, headers })
}
