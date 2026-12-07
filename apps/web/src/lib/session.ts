/**
 * Session token utilities shared between middleware (Edge) and server actions (Node).
 * Uses only sync crypto available in both runtimes.
 */

const COOKIE_NAME = "smia-session";
const MAX_AGE = 60 * 60 * 24 * 30; // 30 days

/**
 * Deterministic session token from password.
 * Uses a simple sync hash that works in both Edge and Node runtimes.
 * This is NOT for password storage — it's a session identifier
 * derived from the known server-side password.
 */
export function sessionToken(password: string): string {
  const input = `smia-v1:${password}`;
  /* FNV-1a-inspired 128-bit hash — deterministic and fast.
     Good enough for a session token (the password itself is the secret). */
  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  let h3 = 0xcbf29ce4;
  let h4 = 0x84222325;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x01000193);
    h3 = Math.imul(h3 ^ (c << 8), 0x01000193);
    h4 = Math.imul(h4 ^ (c << 16), 0x01000193);
  }
  return [h1, h2, h3, h4].map((h) => (h >>> 0).toString(16).padStart(8, "0")).join("");
}

export { COOKIE_NAME, MAX_AGE };
