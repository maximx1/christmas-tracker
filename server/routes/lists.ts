import { Router } from "express";
import { requireList } from "../access.ts";
import { getAuth } from "../auth.ts";
import { run, tx } from "../db.ts";
import { listSummaries, peopleWithTotals, sumTotals } from "../queries.ts";
import { asObject, cleanString, has, HttpError, parseIntStrict, throwIfErrors } from "../util.ts";
import type { FieldError } from "../util.ts";

export const listsRouter = Router();

function parseYear(v: unknown): number | null {
  if (v === null || v === "") return null;
  const y = parseIntStrict(v);
  if (y === null || y < 1900 || y > 2200) throw new HttpError(400, "year must be a number between 1900 and 2200");
  return y;
}

listsRouter.get("/lists", (req, res) => {
  const auth = getAuth(req);
  res.json(listSummaries(auth.user.id, auth.tokenListId));
});

listsRouter.post("/lists", (req, res) => {
  const auth = getAuth(req);
  if (auth.kind === "api_token" && auth.tokenListId !== null) throw new HttpError(403, "list-scoped tokens cannot create lists");
  const body = asObject(req.body);
  const errors: FieldError[] = [];
  const name = cleanString(body.name, "name", 100, errors, true);
  throwIfErrors(errors);
  const year = has(body, "year") ? parseYear(body.year) : null;
  const id = tx(() => {
    const listId = run("INSERT INTO lists (name, year, created_by) VALUES (?, ?, ?)", name!, year, auth.user.id).id;
    run("INSERT INTO list_members (list_id, user_id, role) VALUES (?, ?, 'owner')", listId, auth.user.id);
    return listId;
  });
  res.status(201).json(listSummaries(auth.user.id, id)[0]);
});

listsRouter.get("/lists/:id", (req, res) => {
  const ctx = requireList(req);
  const people = peopleWithTotals(ctx);
  res.json({
    id: ctx.listId,
    name: ctx.name,
    year: ctx.year,
    role: ctx.role,
    my_person_id: ctx.personId,
    people,
    totals: sumTotals(people),
  });
});

listsRouter.patch("/lists/:id", (req, res) => {
  const ctx = requireList(req, "owner");
  const body = asObject(req.body);
  const errors: FieldError[] = [];
  const name = has(body, "name") ? cleanString(body.name, "name", 100, errors, true) : undefined;
  throwIfErrors(errors);
  const year = has(body, "year") ? parseYear(body.year) : undefined;
  if (name !== undefined) run("UPDATE lists SET name = ? WHERE id = ?", name, ctx.listId);
  if (year !== undefined) run("UPDATE lists SET year = ? WHERE id = ?", year, ctx.listId);
  res.json(listSummaries(ctx.userId, ctx.listId)[0]);
});

listsRouter.delete("/lists/:id", (req, res) => {
  const ctx = requireList(req, "owner");
  run("DELETE FROM lists WHERE id = ?", ctx.listId);
  res.json({ ok: true });
});

