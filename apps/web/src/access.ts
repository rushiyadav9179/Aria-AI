// Memory only. No URL, local storage or build-time credential.
let code: string | undefined
export function managerCode() {
  return code
}
export function setManagerCode(value?: string) {
  code = value
}
export function managerFetch(url: string, init: RequestInit = {}, credential = code) {
  const headers = new Headers(init.headers)
  if (credential) headers.set('Authorization', 'Bearer ' + credential)
  return fetch(url, { ...init, headers, redirect: 'error', cache: 'no-store' })
}
