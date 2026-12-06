// Small shared helpers: errors and input validation.

export class HttpError extends Error {
  status: number;
  extra: Record<string, unknown> | undefined;
  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export type FieldError = { field: string; message: string };

export const STATUSES = ["planned", "bought", "wrapped", "given"] as const;
export const ROLES = ["owner", "editor", "viewer"] as const;

export function asObject(v: unknown): Record<string, unknown> {
  if (v === undefined || v === null) return {};
  if (typeof v !== "object" || Array.isArray(v)) throw new HttpError(400, "request body must be a JSON object");
  return v as Record<string, unknown>;
}

export function has(obj: Record<string, unknown>, key: string): boolean {
  return obj[key] !== undefined;
}

/** Trimmed string; pushes an error and returns undefined when invalid. */
export function cleanString(
  v: unknown,
  field: string,
  max: number,
  errors: FieldError[],
  required = false,
): string | undefined {
  if (v === undefined || v === null) {
    if (required) errors.push({ field, message: `${field} is required` });
    return undefined;
  }
  if (typeof v !== "string") {
    errors.push({ field, message: `${field} must be a string` });
    return undefined;
  }
  const s = v.trim();
  if (required && s === "") {
    errors.push({ field, message: `${field} is required` });
    return undefined;
  }
  if (s.length > max) {
    errors.push({ field, message: `${field} must be at most ${max} characters` });
    return undefined;
  }
  return s;
}

export function throwIfErrors(errors: FieldError[]): void {
  const first = errors[0];
  if (first) throw new HttpError(400, first.message, errors.length > 1 ? { errors } : undefined);
}

export function parseIntStrict(v: unknown): number | null {
  if (typeof v === "number" && Number.isInteger(v)) return v;
  if (typeof v === "string" && /^-?\d+$/.test(v.trim())) return Number.parseInt(v, 10);
  return null;
}

/** Dollars (number, numeric string, null/blank) -> cents or null. `undefined` result + error when invalid. */
export function parseCostCents(v: unknown, errors: FieldError[], field = "cost"): number | null | undefined {
  if (v === null || (typeof v === "string" && v.trim() === "")) return null;
  let n: number;
  if (typeof v === "number") n = v;
  else if (typeof v === "string" && /^\$?\s*\d+(\.\d+)?$/.test(v.trim())) n = Number(v.trim().replace(/^\$\s*/, ""));
  else {
    errors.push({ field, message: `${field} must be a number of dollars or null` });
    return undefined;
  }
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) {
    errors.push({ field, message: `${field} must be between 0 and 10,000,000` });
    return undefined;
  }
  return Math.round(n * 100);
}

export interface GiftFields {
  description?: string;
  cost_cents?: number | null;
  quantity?: number;
  status?: (typeof STATUSES)[number];
  giver?: string;
  notes?: string;
  hidden_from_recipient?: boolean;
  show_as_secret?: boolean;
  secret_hides_cost?: boolean;
  /** "Only me": the gift is visible only to the caller (the server stores the caller's id) */
  private?: boolean;
}

/** Validates the writable gift fields that are present in `src`. */
export function parseGiftFields(
  src: Record<string, unknown>,
  errors: FieldError[],
  requireDescription: boolean,
): GiftFields {
  const out: GiftFields = {};
  if (has(src, "description") || requireDescription) {
    const d = cleanString(src.description, "description", 200, errors, true);
    if (d !== undefined) out.description = d;
  }
  if (has(src, "cost")) {
    const c = parseCostCents(src.cost, errors);
    if (c !== undefined) out.cost_cents = c;
  }
  if (has(src, "quantity")) {
    const q = parseIntStrict(src.quantity);
    if (q === null || q < 1 || q > 10000) errors.push({ field: "quantity", message: "quantity must be an integer from 1 to 10000" });
    else out.quantity = q;
  }
  if (has(src, "status")) {
    if (typeof src.status === "string" && (STATUSES as readonly string[]).includes(src.status)) {
      out.status = src.status as (typeof STATUSES)[number];
    } else errors.push({ field: "status", message: `status must be one of ${STATUSES.join(", ")}` });
  }
  for (const [key, max] of [["giver", 500], ["notes", 500]] as const) {
    if (has(src, key)) {
      const s = src[key] === null ? "" : cleanString(src[key], key, max, errors);
      if (s !== undefined) out[key] = s;
    }
  }
  for (const key of ["hidden_from_recipient", "show_as_secret", "secret_hides_cost", "private"] as const) {
    if (has(src, key)) {
      const b = src[key];
      if (typeof b === "boolean") out[key] = b;
      else if (b === 0 || b === 1) out[key] = b === 1;
      else errors.push({ field: key, message: `${key} must be true or false` });
    }
  }
  return out;
}

/** Hiding modes only apply while the gift is hidden from its recipient; otherwise store the defaults. */
export function normalizeSecrecy(hidden: boolean, showAsSecret: boolean, secretHidesCost: boolean): { hidden: boolean; showAsSecret: boolean; secretHidesCost: boolean } {
  return hidden ? { hidden, showAsSecret, secretHidesCost } : { hidden, showAsSecret: false, secretHidesCost: true };
}

export function centsToDollars(cents: number | null): number | null {
  return cents === null ? null : cents / 100;
}
