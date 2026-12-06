import { Router } from "express";
import { getAuth, hashPassword, validatePassword, verifyPassword } from "../auth.ts";
import { get, run } from "../db.ts";
import { asObject, cleanString, has, HttpError, throwIfErrors } from "../util.ts";
import type { FieldError } from "../util.ts";

export const meRouter = Router();

meRouter.get("/me", (req, res) => {
  const auth = getAuth(req);
  res.json({ user: auth.user, auth_kind: auth.kind });
});

meRouter.patch("/me", async (req, res) => {
  const auth = getAuth(req);
  const body = asObject(req.body);
  const errors: FieldError[] = [];
  const displayName = has(body, "display_name") ? cleanString(body.display_name, "display_name", 100, errors, true) : undefined;
  throwIfErrors(errors);

  let newHash: string | undefined;
  if (has(body, "new_password")) {
    const newPassword = validatePassword(body.new_password);
    const row = get<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = ?", auth.user.id);
    if (typeof body.current_password !== "string" || !row || !(await verifyPassword(body.current_password, row.password_hash))) {
      // 403, not 401: the web app treats 401 as "signed out"
      throw new HttpError(403, "current password is incorrect");
    }
    newHash = await hashPassword(newPassword);
  }

  if (displayName !== undefined) run("UPDATE users SET display_name = ? WHERE id = ?", displayName, auth.user.id);
  if (newHash !== undefined) {
    run("UPDATE users SET password_hash = ? WHERE id = ?", newHash, auth.user.id);
    // sign out every other session
    run("DELETE FROM sessions WHERE user_id = ? AND token_hash IS NOT ?", auth.user.id, auth.sessionHash);
  }
  const user = get<{ id: number; username: string; display_name: string }>(
    "SELECT id, username, display_name FROM users WHERE id = ?",
    auth.user.id,
  );
  res.json({ user });
});
