import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { config } from "./config.ts";
import { get, nowIso, run } from "./db.ts";
import { HttpError } from "./util.ts";

export const COOKIE_NAME = "xmas_session";
const SESSION_DAYS = 60;

export interface AuthUser {
  id: number;
  username: string;
  display_name: string;
}

export interface Auth {
  user: AuthUser;
  kind: "session" | "api_token";
  tokenListId: number | null;
  readOnly: boolean;
  /** sha256 of the presented session token (session kind only) */
  sessionHash: string | null;
}

// ---- passwords --------------------------------------------------------------

function scrypt(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"));
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

// a hash to compare against when the username doesn't exist (evens out timing)
let dummyHash: Promise<string> | null = null;
export function dummyVerify(password: string): Promise<boolean> {
  dummyHash ??= hashPassword("not-a-real-password");
  return dummyHash.then((h) => verifyPassword(password, h));
}

export function validatePassword(password: unknown): string {
  if (typeof password !== "string" || password.length < 8) throw new HttpError(400, "password must be at least 8 characters");
  if (password.length > 200) throw new HttpError(400, "password is too long");
  return password;
}

// ---- tokens -----------------------------------------------------------------

export function sha256(s: string): string {
  return crypto.createHash("sha256").update(s).digest("hex");
}

function newToken(prefix: string): string {
  return prefix + crypto.randomBytes(32).toString("base64url");
}

export function newApiToken(): { token: string; hash: string; prefix: string } {
  const token = newToken("xmas_");
  return { token, hash: sha256(token), prefix: token.slice(0, 12) };
}

const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure: config.cookieSecure,
};

export function startSession(res: Response, userId: number): string {
  const token = newToken("sess_");
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  run("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)", sha256(token), userId, expires.toISOString());
  res.cookie(COOKIE_NAME, token, { ...cookieOptions, maxAge: SESSION_DAYS * 86_400_000 });
  return token;
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, cookieOptions);
}

export function purgeExpiredSessions(): void {
  run("DELETE FROM sessions WHERE expires_at < ?", nowIso());
}

// ---- login rate limit (in memory) ---------------------------------------------

const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 10;
const failures = new Map<string, number[]>();

function recentFailures(key: string): number[] {
  const cutoff = Date.now() - WINDOW_MS;
  const list = (failures.get(key) ?? []).filter((t) => t > cutoff);
  if (list.length) failures.set(key, list);
  else failures.delete(key);
  return list;
}

export function loginBlocked(username: string): boolean {
  return recentFailures(username.toLowerCase()).length >= MAX_FAILURES;
}

export function recordLoginFailure(username: string): void {
  const key = username.toLowerCase();
  const list = recentFailures(key);
  list.push(Date.now());
  failures.set(key, list);
}

export function clearLoginFailures(username: string): void {
  failures.delete(username.toLowerCase());
}

// ---- request authentication ---------------------------------------------------

const authByRequest = new WeakMap<Request, Auth>();

export function getAuth(req: Request): Auth {
  const auth = authByRequest.get(req);
  if (!auth) throw new HttpError(401, "authentication required");
  return auth;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    if (!(key in out)) {
      try {
        out[key] = decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        // ignore malformed cookie
      }
    }
  }
  return out;
}

interface UserRow extends AuthUser {
  expires_at?: string;
  list_id?: number | null;
  read_only?: number;
  token_id?: number;
}

function resolveSession(token: string): Auth | null {
  const hash = sha256(token);
  const row = get<UserRow>(
    `SELECT u.id, u.username, u.display_name, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
    hash,
  );
  if (!row) return null;
  if (Date.parse(row.expires_at!) < Date.now()) {
    run("DELETE FROM sessions WHERE token_hash = ?", hash);
    return null;
  }
  return {
    user: { id: row.id, username: row.username, display_name: row.display_name },
    kind: "session",
    tokenListId: null,
    readOnly: false,
    sessionHash: hash,
  };
}

function resolveApiToken(token: string): Auth | null {
  const row = get<UserRow>(
    `SELECT u.id, u.username, u.display_name, t.id AS token_id, t.list_id, t.read_only
       FROM api_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ?`,
    sha256(token),
  );
  if (!row) return null;
  run("UPDATE api_tokens SET last_used_at = ? WHERE id = ?", nowIso(), row.token_id!);
  return {
    user: { id: row.id, username: row.username, display_name: row.display_name },
    kind: "api_token",
    tokenListId: row.list_id ?? null,
    readOnly: row.read_only === 1,
    sessionHash: null,
  };
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Resolves the caller and applies the central API-token / CSRF restrictions. */
export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  const bearer = header && /^Bearer\s+/i.test(header) ? header.replace(/^Bearer\s+/i, "").trim() : null;
  const raw = bearer ?? parseCookies(req.headers.cookie)[COOKIE_NAME] ?? null;
  if (!raw) throw new HttpError(401, "authentication required");

  let auth: Auth | null = null;
  if (raw.startsWith("sess_")) auth = resolveSession(raw);
  else if (raw.startsWith("xmas_")) auth = resolveApiToken(raw);
  if (!auth) throw new HttpError(401, "invalid or expired credentials");

  const safe = SAFE_METHODS.has(req.method);

  // CSRF: cookie-authenticated writes must be JSON (needs a CORS preflight cross-site)
  if (!bearer && !safe) {
    const type = (req.headers["content-type"] ?? "").toLowerCase();
    if (!type.startsWith("application/json")) throw new HttpError(415, "Content-Type must be application/json");
  }

  if (auth.kind === "api_token") {
    if (auth.readOnly && !safe) throw new HttpError(403, "token is read-only");
    const p = req.path;
    if (p === "/tokens" || p.startsWith("/tokens/") || p === "/auth" || p.startsWith("/auth/") || (p === "/me" && req.method !== "GET")) {
      throw new HttpError(403, "not available to API tokens");
    }
  }

  authByRequest.set(req, auth);
  next();
}
