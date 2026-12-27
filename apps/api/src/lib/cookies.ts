import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";

export function getSessionCookieName(secure: boolean): string {
  return secure ? "__Host-ft_session" : "ft_session";
}

export function setSessionCookie(
  c: Context,
  token: string,
  options: { secure: boolean; maxAgeSeconds: number },
): void {
  setCookie(c, getSessionCookieName(options.secure), token, {
    httpOnly: true,
    secure: options.secure,
    sameSite: "Lax",
    path: "/",
    maxAge: options.maxAgeSeconds,
  });
}

export function readSessionCookie(
  c: Context,
  options: { secure: boolean },
): string | undefined {
  return getCookie(c, getSessionCookieName(options.secure));
}

export function clearSessionCookie(
  c: Context,
  options: { secure: boolean },
): void {
  deleteCookie(c, getSessionCookieName(options.secure), {
    httpOnly: true,
    secure: options.secure,
    sameSite: "Lax",
    path: "/",
  });
}
