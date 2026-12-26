// Adds `setCookie` to the type of a reply. The server registers the plugin.
import '@fastify/cookie'
import type { FastifyReply } from 'fastify'
import type { NewSession } from './sessions.ts'

/**
 * Only development and the browser tests have a public URL without HTTPS. A browser accepts neither `Secure` nor the
 * prefix `__Host-` there. Everywhere else the prefix makes the browser refuse a cookie of that name that another host of
 * the same domain set.
 */
function cookieName(publicUrl: URL, name: string): string {
  return isSecure(publicUrl) ? `__Host-${name}` : name
}

function isSecure(publicUrl: URL): boolean {
  return publicUrl.protocol === 'https:'
}

/** The cookie that holds the token of the session. */
export function sessionCookieName(publicUrl: URL): string {
  return cookieName(publicUrl, 'reimbear_session')
}

/** The cookie that ties a sign-in at an identity provider to the browser that started it. */
export function flowCookieName(publicUrl: URL): string {
  return cookieName(publicUrl, 'reimbear_sso')
}

/** Gives the browser its session. Scripts cannot read the cookie, and other sites cannot send a form with it. */
export function setSessionCookie(reply: FastifyReply, publicUrl: URL, session: NewSession): void {
  reply.setCookie(sessionCookieName(publicUrl), session.token, {
    maxAge: session.maxAgeSeconds,
    path: '/',
    httpOnly: true,
    secure: isSecure(publicUrl),
    sameSite: 'lax',
  })
}

/** Makes the browser forget its session. The session itself is ended with `Sessions`. */
export function clearSessionCookie(reply: FastifyReply, publicUrl: URL): void {
  setSessionCookie(reply, publicUrl, { token: '', maxAgeSeconds: 0 })
}
