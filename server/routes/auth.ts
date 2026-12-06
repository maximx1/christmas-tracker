import { Router } from "express";
import {
  clearLoginFailures,
  clearSessionCookie,
  dummyVerify,
  getAuth,
  hashPassword,
  loginBlocked,
  recordLoginFailure,
  startSession,
  validatePassword,
  verifyPassword,
} from "../auth.ts";
import { config } from "../config.ts";
import { get, run } from "../db.ts";
import { asObject, cleanString, HttpError, throwIfErrors } from "../util.ts";
import type { FieldError } from "../util.ts";

/** Unauthenticated: register + login. */
export const authPublic = Router();
/** Authenticated: logout. */
export const authPrivate = Router();

const USERNAME_RE = /^[a-zA-Z0-9_.-]{2,32}$/;

authPublic.post("/auth/register", async (req, res) => {
  if (!config.allowSignup) throw new HttpError(403, "signup is disabled");
  const body = asObject(req.body);
  const errors: FieldError[] = [];
  const username = cleanString(body.username, "username", 32, errors, true);
  const displayName = cleanString(body.display_name, "display_name", 100, errors);
  throwIfErrors(errors);
  if (!USERNAME_RE.test(username!)) throw new HttpError(400, "username must be 2-32 characters: letters, numbers, _ . -");
  const password = validatePassword(body.password);
  if (get("SELECT 1 FROM users WHERE username = ?", username!)) throw new HttpError(409, "username is taken");
  const hash = await hashPassword(password);
  let id: number;
  try {
    id = run("INSERT INTO users (username, display_name, password_hash) VALUES (?, ?, ?)", username!, displayName || username!, hash).id;
  } catch {
    throw new HttpError(409, "username is taken");
  }
  const token = startSession(res, id);
  res.status(201).json({ user: { id, username, display_name: displayName || username }, token });
});

authPublic.post("/auth/login", async (req, res) => {
  const body = asObject(req.body);
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (username && loginBlocked(username)) throw new HttpError(429, "too many failed logins; try again in 15 minutes");
  const row = username
    ? get<{ id: number; username: string; display_name: string; password_hash: string }>(
        "SELECT id, username, display_name, password_hash FROM users WHERE username = ?",
        username,
      )
    : undefined;
  const ok = row ? await verifyPassword(password, row.password_hash) : await dummyVerify(password);
  if (!row || !ok) {
    if (username) recordLoginFailure(username);
    throw new HttpError(401, "invalid username or password");
  }
  clearLoginFailures(username);
  const token = startSession(res, row.id);
  res.json({ user: { id: row.id, username: row.username, display_name: row.display_name }, token });
});

authPrivate.post("/auth/logout", (req, res) => {
  const auth = getAuth(req);
  if (auth.sessionHash) run("DELETE FROM sessions WHERE token_hash = ?", auth.sessionHash);
  clearSessionCookie(res);
  res.json({ ok: true });
});
