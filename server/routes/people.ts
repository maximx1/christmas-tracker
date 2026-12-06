import { Router } from "express";
import { paramId, requireList } from "../access.ts";
import { get, run } from "../db.ts";
import { peopleWithTotals } from "../queries.ts";
import { asObject, cleanString, has, HttpError, parseIntStrict, throwIfErrors } from "../util.ts";
import type { FieldError } from "../util.ts";

export const peopleRouter = Router();

/** Next sort_order so new people land at the end of the list. */
export function nextSortOrder(listId: number): number {
  return get<{ n: number }>("SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM people WHERE list_id = ?", listId)!.n;
}

function parseSortOrder(v: unknown): number {
  const n = parseIntStrict(v);
  if (n === null || Math.abs(n) > 1_000_000) throw new HttpError(400, "sort_order must be an integer");
  return n;
}

function isNameTaken(listId: number, name: string, exceptId?: number): boolean {
  const row = get<{ id: number }>("SELECT id FROM people WHERE list_id = ? AND name = ?", listId, name);
  return !!row && row.id !== exceptId;
}

peopleRouter.get("/lists/:id/people", (req, res) => {
  const ctx = requireList(req);
  res.json(peopleWithTotals(ctx));
});

peopleRouter.post("/lists/:id/people", (req, res) => {
  const ctx = requireList(req, "editor");
  const body = asObject(req.body);
  const errors: FieldError[] = [];
  const name = cleanString(body.name, "name", 100, errors, true);
  const notes = cleanString(body.notes, "notes", 500, errors);
  throwIfErrors(errors);
  if (isNameTaken(ctx.listId, name!)) throw new HttpError(409, "a person with that name already exists on this list");
  const sort = has(body, "sort_order") ? parseSortOrder(body.sort_order) : nextSortOrder(ctx.listId);
  const id = run("INSERT INTO people (list_id, name, notes, sort_order) VALUES (?, ?, ?, ?)", ctx.listId, name!, notes ?? "", sort).id;
  res.status(201).json(peopleWithTotals(ctx, id)[0]);
});

peopleRouter.patch("/lists/:id/people/:personId", (req, res) => {
  const ctx = requireList(req, "editor");
  const personId = paramId(req, "personId", "person");
  if (!get("SELECT 1 FROM people WHERE id = ? AND list_id = ?", personId, ctx.listId)) throw new HttpError(404, "person not found");
  const body = asObject(req.body);
  const errors: FieldError[] = [];
  const name = has(body, "name") ? cleanString(body.name, "name", 100, errors, true) : undefined;
  const notes = has(body, "notes") ? (body.notes === null ? "" : cleanString(body.notes, "notes", 500, errors)) : undefined;
  throwIfErrors(errors);
  const sort = has(body, "sort_order") ? parseSortOrder(body.sort_order) : undefined;
  if (name !== undefined && isNameTaken(ctx.listId, name, personId)) throw new HttpError(409, "a person with that name already exists on this list");
  if (name !== undefined) run("UPDATE people SET name = ? WHERE id = ?", name, personId);
  if (notes !== undefined) run("UPDATE people SET notes = ? WHERE id = ?", notes, personId);
  if (sort !== undefined) run("UPDATE people SET sort_order = ? WHERE id = ?", sort, personId);
  res.json(peopleWithTotals(ctx, personId)[0]);
});

peopleRouter.delete("/lists/:id/people/:personId", (req, res) => {
  const ctx = requireList(req, "editor");
  const personId = paramId(req, "personId", "person");
  const { changes } = run("DELETE FROM people WHERE id = ? AND list_id = ?", personId, ctx.listId);
  if (!changes) throw new HttpError(404, "person not found");
  res.json({ ok: true });
});
