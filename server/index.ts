import path from "node:path";
import express from "express";
import type { ErrorRequestHandler } from "express";
import { purgeExpiredSessions } from "./auth.ts";
import { config } from "./config.ts";
import "./db.ts";
import { helpHandler } from "./routes/help.ts";
import { apiRouter } from "./routes/index.ts";
import { HttpError } from "./util.ts";

purgeExpiredSessions();

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.get("/llms.txt", helpHandler);
app.use("/api/v1", apiRouter);
// anything else under /api is a JSON 404 too
app.use("/api", (_req, _res, next) => next(new HttpError(404, "not found")));

if (config.production) {
  app.use(express.static(config.webDist));
  app.get("/{*splat}", (_req, res) => {
    res.sendFile(path.join(config.webDist, "index.html"));
  });
} else {
  const { createServer } = await import("vite");
  const vite = await createServer({
    configFile: path.join(config.root, "vite.config.ts"),
    root: path.join(config.root, "web"),
    server: { middlewareMode: true },
    appType: "spa",
  });
  app.use(vite.middlewares);
}

const onError: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, ...err.extra });
    return;
  }
  // body-parser errors (bad JSON, too large, ...) carry a status
  const status = typeof err?.status === "number" ? err.status : 500;
  if (status < 500) {
    res.status(status).json({ error: err.type === "entity.parse.failed" ? "invalid JSON body" : err.message || "bad request" });
    return;
  }
  console.error(`${req.method} ${req.originalUrl}`, err);
  res.status(500).json({ error: "internal server error" });
};
app.use(onError);

app.listen(config.port, config.host, () => {
  console.log(`Christmas Tracker on http://${config.host}:${config.port}`);
});
