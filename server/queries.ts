// Shared read queries. Every gift read/aggregate here goes through the visibility helpers in access.ts.

import { giftSql, giftSqlFor, sharedSql } from "./access.ts";
import type { ListCtx, Role } from "./access.ts";
import { all, get } from "./db.ts";
import { centsToDollars } from "./util.ts";

export interface Totals {
  count: number;
  total: number;
  tbd_count: number;
}

/** What every member of the list sees (identical for all of them); see sharedSql() in access.ts. */
export interface Shared {
  count: number;
  total: number;
}

export interface PersonOut extends Totals {
  shared: Shared;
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
  shared_count: number;
  shared_cents: number;
}

/** People of the list with totals over the gifts visible to the caller. */
export function peopleWithTotals(ctx: ListCtx, onlyPersonId?: number): PersonOut[] {
  const sql = giftSqlFor(ctx);
  const sh = sharedSql("sg");
  const rows = all<PersonRow>(
    `SELECT p.id, p.name, p.notes, p.sort_order,
            u.id AS uid, u.display_name AS udn,
            COALESCE(SUM(${sql.count}), 0) AS count,
            COALESCE(SUM(${sql.money}), 0) AS total_cents,
            COALESCE(SUM(${sql.tbd}), 0)   AS tbd,
            (SELECT COALESCE(SUM(${sh.count}), 0) FROM gifts sg WHERE sg.person_id = p.id) AS shared_count,
            (SELECT COALESCE(SUM(${sh.money}), 0) FROM gifts sg WHERE sg.person_id = p.id) AS shared_cents
       FROM people p
       LEFT JOIN list_members m ON m.list_id = p.list_id AND m.person_id = p.id
       LEFT JOIN users u ON u.id = m.user_id
       LEFT JOIN gifts g ON g.person_id = p.id AND ${sql.visible}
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
    shared: { count: r.shared_count, total: r.shared_cents / 100 },
  }));
}

export function sumTotals(people: PersonOut[]): Totals & { people: number; shared: Shared } {
  let cents = 0;
  let count = 0;
  let tbd = 0;
  let sharedCents = 0;
  let sharedCount = 0;
  for (const p of people) {
    cents += Math.round(p.total * 100);
    count += p.count;
    tbd += p.tbd_count;
    sharedCents += Math.round(p.shared.total * 100);
    sharedCount += p.shared.count;
  }
  return { people: people.length, count, total: cents / 100, tbd_count: tbd, shared: { count: sharedCount, total: sharedCents / 100 } };
}

// ---- list summaries (GET /lists, POST /lists, PATCH /lists/:id) -------------------

export interface ListSummary {
  id: number;
  name: string;
  year: number | null;
  role: Role;
  my_person_id: number | null;
  totals: { people: number; count: number; total: number; tbd_count: number; shared: Shared };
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
  shared_count: number;
  shared_cents: number;
}

/** The caller's lists with totals. Visibility is evaluated against the caller's own person_id on each list (m.person_id). */
export function listSummaries(userId: number, onlyListId?: number | null): ListSummary[] {
  const sql = giftSql("g", "m.person_id", "m.user_id");
  const sh = sharedSql("g");
  const rows = all<SummaryRow>(
    `SELECT l.id, l.name, l.year, m.role, m.person_id AS my_person_id,
            (SELECT COUNT(*) FROM people p WHERE p.list_id = l.id) AS people,
            (SELECT COALESCE(SUM(${sql.count}), 0) FROM gifts g WHERE g.list_id = l.id AND ${sql.visible}) AS count,
            (SELECT COALESCE(SUM(${sql.money}), 0) FROM gifts g WHERE g.list_id = l.id AND ${sql.visible}) AS total_cents,
            (SELECT COALESCE(SUM(${sql.tbd}), 0)   FROM gifts g WHERE g.list_id = l.id AND ${sql.visible}) AS tbd,
            (SELECT COALESCE(SUM(${sh.count}), 0) FROM gifts g WHERE g.list_id = l.id) AS shared_count,
            (SELECT COALESCE(SUM(${sh.money}), 0) FROM gifts g WHERE g.list_id = l.id) AS shared_cents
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
    totals: {
      people: r.people,
      count: r.count,
      total: r.total_cents / 100,
      tbd_count: r.tbd,
      shared: { count: r.shared_count, total: r.shared_cents / 100 },
    },
  }));
}

// ---- gifts -------------------------------------------------------------------

export interface GiftOut {
  id: number;
  person_id: number;
  person_name: string;
  description: string;
  /** cost of ONE item in dollars, or null (unknown / hidden) */
  cost: number | null;
  /** cost * quantity in dollars, or null (unknown / hidden) */
  line_total: number | null;
  quantity: number;
  status: string;
  giver: string;
  notes: string;
  hidden_from_recipient: boolean;
  show_as_secret: boolean;
  secret_hides_cost: boolean;
  /** "Only me": visible only to the caller (true only ever appears for the owner); the three flags above are ignored while private */
  private: boolean;
  /** true when the caller is the recipient and sees a redacted "Secret gift" */
  secret: boolean;
  /** true when the cost was withheld from the caller (secret gift with its price hidden) */
  cost_hidden: boolean;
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
  show_as_secret: number;
  secret_hides_cost: number;
  is_private: number;
  secret_to_me: number;
  created_by: number | null;
  creator_name: string | null;
  created_at: string;
  updated_at: string;
}

/** Builds the API object. Redaction for the recipient happens HERE, on the server. */
function giftFromRow(r: GiftRow): GiftOut {
  const secret = r.secret_to_me === 1;
  const costHidden = secret && r.secret_hides_cost === 1;
  const cost = costHidden ? null : centsToDollars(r.cost_cents);
  const lineTotal = costHidden || r.cost_cents === null ? null : (r.cost_cents * r.quantity) / 100;
  return {
    id: r.id,
    person_id: r.person_id,
    person_name: r.person_name,
    description: secret ? "Secret gift" : r.description,
    cost,
    line_total: lineTotal,
    quantity: r.quantity,
    status: r.status,
    giver: secret ? "" : r.giver,
    notes: secret ? "" : r.notes,
    hidden_from_recipient: r.hidden_from_recipient === 1,
    show_as_secret: r.show_as_secret === 1,
    secret_hides_cost: r.secret_hides_cost === 1,
    private: r.is_private === 1,
    secret,
    cost_hidden: costHidden,
    created_by: secret || r.created_by === null ? null : { id: r.created_by, display_name: r.creator_name ?? "" },
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function giftSelect(ctx: ListCtx): string {
  return `SELECT g.id, g.person_id, p.name AS person_name, g.description, g.cost_cents, g.quantity,
       g.status, g.giver, g.notes, g.hidden_from_recipient, g.show_as_secret, g.secret_hides_cost,
       CASE WHEN ${giftSqlFor(ctx).isPrivate} THEN 1 ELSE 0 END AS is_private,
       CASE WHEN ${giftSqlFor(ctx).secret} THEN 1 ELSE 0 END AS secret_to_me,
       g.created_by, u.display_name AS creator_name, g.created_at, g.updated_at
  FROM gifts g
  JOIN people p ON p.id = g.person_id
  LEFT JOIN users u ON u.id = g.created_by`;
}

/** Gifts visible to the caller (redacted where they are the recipient of a secret gift), newest first. */
export function listGifts(ctx: ListCtx, personId?: number): GiftOut[] {
  const rows = all<GiftRow>(
    `${giftSelect(ctx)}
      WHERE g.list_id = ? AND ${giftSqlFor(ctx).visible} ${personId === undefined ? "" : "AND g.person_id = ?"}
      ORDER BY g.created_at DESC, g.id DESC`,
    ...(personId === undefined ? [ctx.listId] : [ctx.listId, personId]),
  );
  return rows.map(giftFromRow);
}

/** One gift by id (redacted for the recipient of a secret gift), or undefined when it doesn't exist OR the caller may not see it. */
export function getVisibleGift(ctx: ListCtx, giftId: number): GiftOut | undefined {
  const row = get<GiftRow>(`${giftSelect(ctx)} WHERE g.id = ? AND g.list_id = ? AND ${giftSqlFor(ctx).visible}`, giftId, ctx.listId);
  return row ? giftFromRow(row) : undefined;
}

/** Like getVisibleGift, but also undefined for a secret gift the caller is the recipient of: they may not modify those. */
export function getEditableGift(ctx: ListCtx, giftId: number): GiftOut | undefined {
  const gift = getVisibleGift(ctx, giftId);
  return gift && !gift.secret ? gift : undefined;
}
