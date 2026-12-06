import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function int(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  root,
  port: int(process.env.PORT, 3000),
  host: process.env.HOST || "0.0.0.0",
  dbPath: process.env.DB_PATH
    ? path.resolve(process.env.DB_PATH)
    : path.join(root, "data", "christmas.db"),
  allowSignup: bool(process.env.ALLOW_SIGNUP, true),
  cookieSecure: bool(process.env.COOKIE_SECURE, false),
  production: process.env.NODE_ENV === "production",
  webDist: path.join(root, "web", "dist"),
  apiDoc: path.join(root, "docs", "API.md"),
};
