import fs from "node:fs";
import type { Request, Response } from "express";
import { config } from "../config.ts";

/** Serves docs/API.md as markdown (no auth). Read per request so edits show up without a restart. */
export function helpHandler(_req: Request, res: Response): void {
  let text: string;
  try {
    text = fs.readFileSync(config.apiDoc, "utf8");
  } catch {
    text = "# Christmas Tracker API\n\nDocumentation file is missing (docs/API.md).\n";
  }
  res.type("text/markdown; charset=utf-8").send(text);
}
