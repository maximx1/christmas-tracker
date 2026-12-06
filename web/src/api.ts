// Typed wrappers for the Christmas Tracker HTTP API (/api/v1).
// Money is dollars (number) or null (TBD).

export type Role = "owner" | "editor" | "viewer";
export type GiftStatus = "planned" | "bought" | "wrapped" | "given";
export const STATUSES: GiftStatus[] = ["planned", "bought", "wrapped", "given"];
export const ROLES: Role[] = ["owner", "editor", "viewer"];

export interface User {
  id: number;
  username: string;
  display_name: string;
}

export interface Totals {
  count: number;
  total: number;
  tbd_count: number;
}
/** What every member of the list sees (identical for all of them; never reveals anything hidden). */
export interface Shared {
  count: number;
  total: number;
}
export interface ListTotals extends Totals {
  people: number;
  shared: Shared;
}

export interface ListSummary {
  id: number;
  name: string;
  year: number | null;
  role: Role;
  my_person_id: number | null;
  totals: ListTotals;
}

export interface Person extends Totals {
  shared: Shared;
  id: number;
  name: string;
  notes: string;
  sort_order: number;
  linked_user: { id: number; display_name: string } | null;
}

export interface ListDetail {
  id: number;
  name: string;
  year: number | null;
  role: Role;
  my_person_id: number | null;
  people: Person[];
  totals: ListTotals;
}

export interface Member {
  user_id: number;
  username: string;
  display_name: string;
  role: Role;
  person_id: number | null;
}

export interface Gift {
  id: number;
  person_id: number;
  person_name: string;
  description: string;
  /** cost of ONE item (null = unknown, or hidden: see cost_hidden) */
  cost: number | null;
  /** cost × quantity (null when cost is null) */
  line_total: number | null;
  quantity: number;
  status: GiftStatus;
  giver: string;
  notes: string;
  hidden_from_recipient: boolean;
  show_as_secret: boolean;
  secret_hides_cost: boolean;
  /** "Only me": only you can see this gift (the three flags above are ignored while it is private). */
  private: boolean;
  /** You are the recipient and this is a redacted "Secret gift" (read-only). */
  secret: boolean;
  /** The price was withheld from you (secret gift with its price hidden). */
  cost_hidden: boolean;
  created_by: { id: number; display_name: string } | null;
  created_at: string;
  updated_at: string;
}

export interface GiftInput {
  person_id?: number;
  person_name?: string;
  description?: string;
  cost?: number | null;
  quantity?: number;
  status?: GiftStatus;
  giver?: string;
  notes?: string;
  hidden_from_recipient?: boolean;
  show_as_secret?: boolean;
  secret_hides_cost?: boolean;
  private?: boolean;
}

export interface ApiToken {
  id: number;
  name: string;
  token_prefix: string;
  list_id: number | null;
  list_name: string | null;
  read_only: boolean;
  created_at: string;
  last_used_at: string | null;
}
export interface NewApiToken extends ApiToken {
  token: string;
}

export interface ImportResult {
  dry_run: boolean;
  people_created: string[];
  gifts_created: number;
  gifts_skipped: { index: number; reason: string }[];
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

const BASE = "/api/v1";

interface ReqOpts {
  /** Don't redirect to /login on 401 (used for the initial /me probe and login form). */
  quiet?: boolean;
}

async function request<T>(method: string, path: string, body?: unknown, opts: ReqOpts = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (method !== "GET") headers["Content-Type"] = "application/json";
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      credentials: "same-origin",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the server. Check your connection.", 0);
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    if (res.status === 401 && !opts.quiet) {
      const p = location.pathname;
      if (p !== "/login" && p !== "/register") location.assign("/login");
    }
    const msg =
      data && typeof data === "object" && "error" in data && typeof (data as { error: unknown }).error === "string"
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

const get = <T>(p: string, o?: ReqOpts) => request<T>("GET", p, undefined, o);
const post = <T>(p: string, b?: unknown, o?: ReqOpts) => request<T>("POST", p, b, o);
const patch = <T>(p: string, b: unknown) => request<T>("PATCH", p, b);
const del = <T>(p: string) => request<T>("DELETE", p);

export const api = {
  // auth & account
  register: (b: { username: string; password: string; display_name: string }) =>
    post<{ user: User; token: string }>("/auth/register", b, { quiet: true }),
  login: (b: { username: string; password: string }) =>
    post<{ user: User; token: string }>("/auth/login", b, { quiet: true }),
  logout: () => post<{ ok: true }>("/auth/logout", undefined, { quiet: true }),
  me: () => get<{ user: User; auth_kind: string }>("/me", { quiet: true }),
  updateMe: (b: { display_name?: string; new_password?: string; current_password?: string }) =>
    patch<{ user: User }>("/me", b),

  // tokens
  listTokens: () => get<ApiToken[]>("/tokens"),
  createToken: (b: { name: string; list_id?: number | null; read_only?: boolean }) =>
    post<NewApiToken>("/tokens", b),
  deleteToken: (id: number) => del<{ ok: true }>(`/tokens/${id}`),

  // lists
  listLists: () => get<ListSummary[]>("/lists"),
  createList: (b: { name: string; year?: number }) => post<ListSummary>("/lists", b),
  getList: (id: number) => get<ListDetail>(`/lists/${id}`),
  updateList: (id: number, b: { name?: string; year?: number | null }) =>
    patch<{ id: number; name: string; year: number | null }>(`/lists/${id}`, b),
  deleteList: (id: number) => del<{ ok: true }>(`/lists/${id}`),

  // members
  listMembers: (id: number) => get<Member[]>(`/lists/${id}/members`),
  addMember: (id: number, b: { username: string; role: Role; person_id?: number | null }) =>
    post<Member>(`/lists/${id}/members`, b),
  updateMember: (id: number, userId: number, b: { role?: Role; person_id?: number | null }) =>
    patch<Member>(`/lists/${id}/members/${userId}`, b),
  removeMember: (id: number, userId: number) => del<{ ok: true }>(`/lists/${id}/members/${userId}`),

  // people
  listPeople: (id: number) => get<Person[]>(`/lists/${id}/people`),
  createPerson: (id: number, b: { name: string; notes?: string; sort_order?: number }) =>
    post<Person>(`/lists/${id}/people`, b),
  updatePerson: (id: number, personId: number, b: { name?: string; notes?: string; sort_order?: number }) =>
    patch<Person>(`/lists/${id}/people/${personId}`, b),
  deletePerson: (id: number, personId: number) => del<{ ok: true }>(`/lists/${id}/people/${personId}`),

  // gifts
  listGifts: (id: number, personId?: number) =>
    get<Gift[]>(`/lists/${id}/gifts${personId != null ? `?person_id=${personId}` : ""}`),
  createGift: (id: number, b: GiftInput) => post<Gift>(`/lists/${id}/gifts`, b),
  getGift: (id: number, giftId: number) => get<Gift>(`/lists/${id}/gifts/${giftId}`),
  updateGift: (id: number, giftId: number, b: GiftInput) => patch<Gift>(`/lists/${id}/gifts/${giftId}`, b),
  deleteGift: (id: number, giftId: number) => del<{ ok: true }>(`/lists/${id}/gifts/${giftId}`),
  /** Copies a gift (all its fields) to other people on the list; returns the new gifts. */
  copyGift: (id: number, giftId: number, personIds: number[]) =>
    post<{ gifts: Gift[] }>(`/lists/${id}/gifts/${giftId}/copy`, { person_ids: personIds }).then((r) => r.gifts),

  // bulk import (used by bots; typed for completeness)
  importData: (
    id: number,
    b: {
      dry_run?: boolean;
      allow_duplicates?: boolean;
      people?: { name: string; notes?: string }[];
      gifts?: (Omit<GiftInput, "person_id" | "person_name"> & { person: string })[];
    },
  ) => post<ImportResult>(`/lists/${id}/import`, b),
};

// ---------- helpers ----------

const moneyFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/** `$1,234.50`; null → "TBD". */
export function fmtMoney(n: number | null | undefined): string {
  return n == null ? "TBD" : moneyFmt.format(n);
}

/** True when the caller's own totals match what everyone sees. */
export function sameAsShared(t: Totals, s: Shared): boolean {
  return t.count === s.count && Math.round(t.total * 100) === Math.round(s.total * 100);
}

/** How a gift is kept from others: "Only you" for a private gift, else how it is kept from its (linked) recipient (`name`); null when it isn't. */
export function secrecyLabel(g: Gift, name: string | null): string | null {
  if (g.private) return "Only you";
  if (name === null || !g.hidden_from_recipient) return null;
  if (!g.show_as_secret) return `Hidden from ${name}`;
  return g.secret_hides_cost ? `Secret to ${name}` : `Secret to ${name} (price shown)`;
}

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function plural(n: number, one: string, many = one + "s"): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function canEdit(role: Role | undefined): boolean {
  return role === "owner" || role === "editor";
}
