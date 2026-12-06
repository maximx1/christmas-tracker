// Shared read queries. Every gift read/aggregate here goes through the visibility helpers in access.ts.

import { giftVisibleSql, visibleTo } from "./access.ts";
import type { ListCtx, Role } from "./access.ts";
import { all, get } from "./db.ts";
import { centsToDollars } from "./util.ts";

export interface Totals {
  count: number;
  total: number;
  tbd_count: number;
}

export interface PersonOut extends Totals {
  id: number;
  name: string;
  notes: string;
  sort_order: number;
  linked_user: { id: number; display_name: string } | null;
}

interface PersonRow {
  id: number;
  name: string;
  notes: string;
  sort_order: number;
  uid: number | null;
  udn: string | null;
  count: number;
  total_cents: number;
  tbd: number;
}

/** People of the list with totals over the gifts visible to the caller. */
export function peopleWithTotals(ctx: ListCtx, onlyPersonId?: number): PersonOut[] {
  const rows = all<PersonRow>(
    `SELECT p.id, p.name, p.notes, p.sort_order,
            u.id AS uid, u.display_name AS udn,
            COALESCE(SUM(g.quantity), 0)   AS count,
            COALESCE(SUM(g.cost_cents), 0) AS total_cents,
            COUNT(g.id) - COUNT(g.cost_cents) AS tbd
       FROM people p
       LEFT JOIN list_members m ON m.list_id = p.list_id AND m.person_id = p.id
       LEFT JOIN users u ON u.id = m.user_id
       LEFT JOIN gifts g ON g.person_id = p.id AND ${visibleTo(ctx, "g")}
      WHERE p.list_id = ? ${onlyPersonId === undefined ? "" : "AND p.id = ?"}
      GROUP BY p.id
      ORDER BY p.sort_order, p.name`,
    ...(onlyPersonId === undefined ? [ctx.listId] : [ctx.listId, onlyPersonId]),
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    notes: r.notes,
    sort_order: r.sort_order,
    linked_user: r.uid === null ? null : { id: r.uid, display_name: r.udn ?? "" },
    count: r.count,
    total: r.total_cents / 100,
    tbd_count: r.tbd,
  }));
}

export function sumTotals(people: PersonOut[]): Totals & { people: number } {
  let cents = 0;
  let count = 0;
  let tbd = 0;
  for (const p of people) {
    cents += Math.round(p.total * 100);
    count += p.count;
    tbd += p.tbd_count;
  }
  return { people: people.length, count, total: cents / 100, tbd_count: tbd };
}

// ---- list summaries (GET /lists, POST /lists, PATCH /lists/:id) -------------------

export interface ListSummary {
  id: number;
  name: string;
  year: number | null;
  role: Role;
  my_person_id: number | null;
  totals: { people: number; count: number; total: number; tbd_count: number };
}

interface SummaryRow {
  id: number;
  name: string;
  year: number | null;
  role: Role;
  my_person_id: number | null;
  people: number;
  count: number;
  total_cents: number;
  tbd: number;
}

/** The caller's lists with totals. Visibility is evaluated against the caller's own person_id on each list (m.person_id). */
export function listSummaries(userId: number, onlyListId?: number | null): ListSummary[] {
  const vis = giftVisibleSql("g", "m.person_id");
  const rows = all<SummaryRow>(
    `SELECT l.id, l.name, l.year, m.role, m.person_id AS my_person_id,
            (SELECT COUNT(*) FROM people p WHERE p.list_id = l.id) AS people,
            (SELECT COALESCE(SUM(g.quantity), 0)   FROM gifts g WHERE g.list_id = l.id AND ${vis}) AS count,
            (SELECT COALESCE(SUM(g.cost_cents), 0) FROM gifts g WHERE g.list_id = l.id AND ${vis}) AS total_cents,
            (SELECT COUNT(*) FROM gifts g WHERE g.list_id = l.id AND g.cost_cents IS NULL AND ${vis}) AS tbd
       FROM lists l
       JOIN list_members m ON m.list_id = l.id AND m.user_id = ?
      ${onlyListId == null ? "" : "WHERE l.id = ?"}
      ORDER BY l.year IS NULL, l.year DESC, l.id DESC`,
    ...(onlyListId == null ? [userId] : [userId, onlyListId]),
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    year: r.year,
    role: r.role,
    my_person_id: r.my_person_id,
    totals: { people: r.people, count: r.count, total: r.total_cents / 100, tbd_count: r.tbd },
  }));
}

// ---- gifts -------------------------------------------------------------------

export interface GiftOut {
  id: number;
  person_id: number;
  person_name: string;
  description: string;
  cost: number | null;
  quantity: number;
  status: string;
  giver: string;
  notes: string;
  hidden_from_recipient: boolean;
  created_by: { id: number; display_name: string } | null;
  created_at: string;
  updated_at: string;
}

interface GiftRow {
  id: number;
  person_id: number;
  person_name: string;
  description: string;
  cost_cents: number | null;
  quantity: number;
  status: string;
  giver: string;
  notes: string;
  hidden_from_recipient: number;
  created_by: number | null;
  creator_name: string | null;
  created_at: string;
  updated_at: string;
}

function giftFromRow(r: GiftRow): GiftOut {
  return {
    id: r.id,
    person_id: r.person_id,
    person_name: r.person_name,
    description: r.description,
    cost: centsToDollars(r.cost_cents),
    quantity: r.quantity,
    status: r.status,
    giver: r.giver,
    notes: r.notes,
    hidden_from_recipient: r.hidden_from_recipient === 1,
    created_by: r.created_by === null ? null : { id: r.created_by, display_name: r.creator_name ?? "" },
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

const GIFT_SELECT = `SELECT g.id, g.person_id, p.name AS person_name, g.description, g.cost_cents, g.quantity,
       g.status, g.giver, g.notes, g.hidden_from_recipient, g.created_by, u.display_name AS creator_name,
       g.created_at, g.updated_at
  FROM gifts g
  JOIN people p ON p.id = g.person_id
  LEFT JOIN users u ON u.id = g.created_by`;

/** Gifts visible to the caller, newest first. */
export function listGifts(ctx: ListCtx, personId?: number): GiftOut[] {
  const rows = all<GiftRow>(
    `${GIFT_SELECT}
      WHERE g.list_id = ? AND ${visibleTo(ctx, "g")} ${personId === undefined ? "" : "AND g.person_id = ?"}
      ORDER BY g.created_at DESC, g.id DESC`,
    ...(personId === undefined ? [ctx.listId] : [ctx.listId, personId]),
  );
  return rows.map(giftFromRow);
}

/** One gift by id, or undefined when it doesn't exist OR the caller may not see it. */
export function getVisibleGift(ctx: ListCtx, giftId: number): GiftOut | undefined {
  const row = get<GiftRow>(`${GIFT_SELECT} WHERE g.id = ? AND g.list_id = ? AND ${visibleTo(ctx, "g")}`, giftId, ctx.listId);
  return row ? giftFromRow(row) : undefined;
}
