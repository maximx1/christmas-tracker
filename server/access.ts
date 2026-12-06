// List roles + THE gift privacy rules. Everything that reads or aggregates gifts goes through
// giftSql() / giftSqlFor() so the privacy rules live in exactly one place.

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
 * The gift privacy rules as SQL fragments, for gift row `g` (an alias) and a caller whose linked person is
 * `me` (an SQL expression: a literal from personIdSql(), or a column like m.person_id) and whose user id is
 * `uid` (an SQL expression: a literal from userIdSql(), or a column like m.user_id). `IS` is used so a
 * caller with no linked person (NULL) is nobody's recipient and sees everything.
 *
 *   mine      = private_to IS NULL OR private_to = uid                  ("Only me" gifts exist only for their owner)
 *   forMe     = private_to IS NULL AND hidden_from_recipient = 1 AND person_id IS me
 *                                                                        (the caller is the gift's recipient; the
 *                                                                         secrecy flags never apply to a private gift)
 *   visible   = mine AND NOT (forMe AND show_as_secret = 0)             (hidden mode: invisible to the recipient)
 *   secret    = forMe AND show_as_secret = 1                            (the recipient sees a redacted "Secret gift")
 *   hidesCost = secret AND secret_hides_cost = 1                        (...and its price is hidden from them)
 *
 * Contributions of a gift to the caller's totals (only meaningful for visible gifts):
 *   count = quantity; money = cost_cents * quantity (NULL when the cost is unknown, 0 when hidesCost);
 *   tbd = 1 when the cost is unknown, except 0 when hidesCost. Aggregates must add the `visible` condition
 *   themselves (in the WHERE / JOIN) so every total is computed with the same rule.
 */
export interface GiftSql {
  visible: string;
  secret: string;
  hidesCost: string;
  /** true for a gift marked "Only me" (only ever visible to its owner) */
  isPrivate: string;
  /** visible and not redacted: gifts the caller sees exactly as stored */
  plain: string;
  count: string;
  money: string;
  tbd: string;
}

export function giftSql(giftAlias: string, me: string, uid: string): GiftSql {
  const g = giftAlias;
  const mine = `(${g}.private_to IS NULL OR ${g}.private_to = ${uid})`;
  const forMe = `(${g}.private_to IS NULL AND ${g}.hidden_from_recipient = 1 AND ${g}.person_id IS ${me})`;
  const secret = `(${forMe} AND ${g}.show_as_secret = 1)`;
  const hidesCost = `(${secret} AND ${g}.secret_hides_cost = 1)`;
  return {
    visible: `(${mine} AND NOT (${forMe} AND ${g}.show_as_secret = 0))`,
    secret,
    hidesCost,
    isPrivate: `(${g}.private_to IS NOT NULL)`,
    plain: `(${mine} AND NOT ${forMe})`,
    count: `${g}.quantity`,
    money: `CASE WHEN ${hidesCost} THEN 0 ELSE ${g}.cost_cents * ${g}.quantity END`,
    tbd: `CASE WHEN ${g}.id IS NOT NULL AND ${g}.cost_cents IS NULL AND NOT ${hidesCost} THEN 1 ELSE 0 END`,
  };
}

/**
 * What EVERY member of the list sees, whoever they are: per gift, the minimum it contributes to any member's
 * numbers. Gift row `g`; "linked" = the gift's person has an account linked on this list. A gift hidden from a
 * person with no linked account is hidden from nobody, so it counts. Private gifts count for nobody.
 *
 *   count = quantity       when shared-visible, else 0
 *   money = cost * quantity when shared-visible, the cost is known and it is not (secret AND price hidden), else 0
 */
export interface SharedSql {
  count: string;
  money: string;
}

export function sharedSql(giftAlias: string): SharedSql {
  const g = giftAlias;
  const linked = `EXISTS (SELECT 1 FROM list_members lm WHERE lm.list_id = ${g}.list_id AND lm.person_id = ${g}.person_id)`;
  const hiddenFromLinked = `(${g}.hidden_from_recipient = 1 AND ${linked})`;
  const visible = `(${g}.private_to IS NULL AND NOT (${hiddenFromLinked} AND ${g}.show_as_secret = 0))`;
  const priceHidden = `(${hiddenFromLinked} AND ${g}.show_as_secret = 1 AND ${g}.secret_hides_cost = 1)`;
  return {
    count: `CASE WHEN ${visible} THEN ${g}.quantity ELSE 0 END`,
    money: `CASE WHEN ${visible} AND ${g}.cost_cents IS NOT NULL AND NOT ${priceHidden} THEN ${g}.cost_cents * ${g}.quantity ELSE 0 END`,
  };
}

/** Safe SQL literal for a person id (always an integer from our own DB, or NULL). */
export function personIdSql(personId: number | null): string {
  return personId === null ? "NULL" : String(Math.trunc(personId));
}

/** Safe SQL literal for a user id (always an integer from our own DB). */
export function userIdSql(userId: number): string {
  return String(Math.trunc(userId));
}

/** Privacy fragments for the calling member of a list. */
export function giftSqlFor(ctx: ListCtx, giftAlias = "g"): GiftSql {
  return giftSql(giftAlias, personIdSql(ctx.personId), userIdSql(ctx.userId));
}

/** Visibility fragment for the calling member of a list. */
export function visibleTo(ctx: ListCtx, giftAlias = "g"): string {
  return giftSqlFor(ctx, giftAlias).visible;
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
