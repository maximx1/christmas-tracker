import { Router } from "express";
import { getAuth, newApiToken } from "../auth.ts";
import { parseId } from "../access.ts";
import { all, get, run } from "../db.ts";
import { asObject, cleanString, has, HttpError, throwIfErrors } from "../util.ts";
import type { FieldError } from "../util.ts";

export const tokensRouter = Router();

interface TokenRow {
  id: number;
  name: string;
  token_prefix: string;
  list_id: number | null;
  list_name: string | null;
  read_only: number;
  created_at: string;
  last_used_at: string | null;
}

function tokenOut(r: TokenRow) {
  return {
    id: r.id,
    name: r.name,
    token_prefix: r.token_prefix,
    list_id: r.list_id,
    list_name: r.list_name,
    read_only: r.read_only === 1,
    created_at: r.created_at,
    last_used_at: r.last_used_at,
  };
}

const SELECT = `SELECT t.id, t.name, t.token_prefix, t.list_id, l.name AS list_name, t.read_only, t.created_at, t.last_used_at
  FROM api_tokens t LEFT JOIN lists l ON l.id = t.list_id`;

tokensRouter.get("/tokens", (req, res) => {
  const auth = getAuth(req);
  res.json(all<TokenRow>(`${SELECT} WHERE t.user_id = ? ORDER BY t.id DESC`, auth.user.id).map(tokenOut));
});

tokensRouter.post("/tokens", (req, res) => {
  const auth = getAuth(req);
  const body = asObject(req.body);
  const errors: FieldError[] = [];
  const name = cleanString(body.name, "name", 100, errors, true);
  throwIfErrors(errors);

  let listId: number | null = null;
  if (has(body, "list_id") && body.list_id !== null) {
    listId = typeof body.list_id === "number" ? body.list_id : parseId(String(body.list_id));
    const member = listId !== null && Number.isInteger(listId)
      ? get("SELECT 1 FROM list_members WHERE list_id = ? AND user_id = ?", listId, auth.user.id)
      : undefined;
    if (!member) throw new HttpError(404, "list not found");
  }
  if (has(body, "read_only") && typeof body.read_only !== "boolean") throw new HttpError(400, "read_only must be true or false");
  const readOnly = body.read_only === true;

  const t = newApiToken();
  const id = run(
    "INSERT INTO api_tokens (user_id, name, token_hash, token_prefix, list_id, read_only) VALUES (?, ?, ?, ?, ?, ?)",
    auth.user.id,
    name!,
    t.hash,
    t.prefix,
    listId,
    readOnly ? 1 : 0,
  ).id;
  const row = get<TokenRow>(`${SELECT} WHERE t.id = ?`, id)!;
  res.status(201).json({ ...tokenOut(row), token: t.token });
});

tokensRouter.delete("/tokens/:id", (req, res) => {
  const auth = getAuth(req);
  const id = parseId(req.params.id);
  const changes = id === null ? 0 : run("DELETE FROM api_tokens WHERE id = ? AND user_id = ?", id, auth.user.id).changes;
  if (!changes) throw new HttpError(404, "token not found");
  res.json({ ok: true });
});
