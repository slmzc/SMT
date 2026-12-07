"use server";

import { cookies } from "next/headers";
import { sessionToken, COOKIE_NAME, MAX_AGE } from "@/lib/session";

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function loginAction(_prev: unknown, fd: FormData): Promise<{ ok: boolean; message: string; at: number }> {
  const password = process.env.SMIA_ACCESS_PASSWORD;
  if (!password) return { ok: false, message: "Authentication is not configured.", at: Date.now() };

  const supplied = (fd.get("password") as string) ?? "";
  if (!supplied.trim()) return { ok: false, message: "Please enter the access password.", at: Date.now() };

  if (!safeEqual(supplied, password)) {
    return { ok: false, message: "Incorrect password. Please try again.", at: Date.now() };
  }

  const jar = await cookies();
  jar.set(COOKIE_NAME, sessionToken(password), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE,
  });

  return { ok: true, message: "Welcome to SMR 2.0", at: Date.now() };
}

export async function logoutAction(): Promise<{ ok: boolean; message: string; at: number }> {
  const jar = await cookies();
  jar.delete(COOKIE_NAME);
  return { ok: true, message: "Logged out.", at: Date.now() };
}

/** Check if a session cookie is valid — used by server components. */
export async function verifySession(cookieValue: string | undefined): Promise<boolean> {
  const password = process.env.SMIA_ACCESS_PASSWORD;
  if (!password || !cookieValue) return false;
  return cookieValue === sessionToken(password);
}
