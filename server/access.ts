// List roles + THE gift visibility rule. Everything that reads or aggregates gifts goes through
// giftVisibleSql() so the privacy rule lives in exactly one place.

import type { Request } from "express";
import { getAuth } from "./auth.ts";
import { get } from "./db.ts";
import { HttpError, ROLES } from "./util.ts";

export type Role = (typeof ROLES)[number];

const RANK: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 };

export interface ListCtx {
  listId: number;
  name: string;
  year: number | null;
  userId: number;
  role: Role;
  /** the people.id this account is linked to on this list (the "recipient" it must not see hidden gifts for) */
  personId: number | null;
}

/**
 * SQL boolean expression: is gift row `giftAlias` visible to a caller whose linked person is
 * `myPersonExpr` (an SQL expression: a literal from personIdSql(), or a column like m.person_id)?
 *
 * visible  <=>  NOT (hidden_from_recipient = 1 AND gift.person_id = myPersonId)
 * `IS` is used so a caller with no linked person (NULL) can see everything.
 */
export function giftVisibleSql(giftAlias: string, myPersonExpr: string): string {
  return `NOT (${giftAlias}.hidden_from_recipient = 1 AND ${giftAlias}.person_id IS ${myPersonExpr})`;
}

/** Safe SQL literal for a person id (always an integer from our own DB, or NULL). */
export function personIdSql(personId: number | null): string {
  return personId === null ? "NULL" : String(Math.trunc(personId));
}

/** Visibility fragment for the calling member of a list. */
export function visibleTo(ctx: ListCtx, giftAlias = "g"): string {
  return giftVisibleSql(giftAlias, personIdSql(ctx.personId));
}

export function parseId(v: unknown): number | null {
  return typeof v === "string" && /^\d{1,15}$/.test(v) ? Number(v) : null;
}

export function paramId(req: Request, name: string, label: string): number {
  const id = parseId(req.params[name]);
  if (id === null) throw new HttpError(404, `${label} not found`);
  return id;
}

/** Loads the list named by `:id` for the caller. 404 for non-members (and out-of-scope API tokens); 403 if the role is too low. */
export function requireList(req: Request, minRole: Role = "viewer"): ListCtx {
  const auth = getAuth(req);
  const listId = parseId(req.params.id);
  if (listId === null) throw new HttpError(404, "list not found");
  if (auth.tokenListId !== null && auth.tokenListId !== listId) throw new HttpError(404, "list not found");
  const row = get<{ name: string; year: number | null; role: Role; person_id: number | null }>(
    `SELECT l.name, l.year, m.role, m.person_id
       FROM lists l JOIN list_members m ON m.list_id = l.id AND m.user_id = ?
      WHERE l.id = ?`,
    auth.user.id,
    listId,
  );
  if (!row) throw new HttpError(404, "list not found");
  if (RANK[row.role] < RANK[minRole]) throw new HttpError(403, `requires ${minRole} role`);
  return { listId, name: row.name, year: row.year, userId: auth.user.id, role: row.role, personId: row.person_id };
}
