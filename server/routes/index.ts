import { Router } from "express";
import { authenticate } from "../auth.ts";
import { HttpError } from "../util.ts";
import { authPrivate, authPublic } from "./auth.ts";
import { giftsRouter } from "./gifts.ts";
import { helpHandler } from "./help.ts";
import { importRouter } from "./import.ts";
import { listsRouter } from "./lists.ts";
import { meRouter } from "./me.ts";
import { membersRouter } from "./members.ts";
import { peopleRouter } from "./people.ts";
import { tokensRouter } from "./tokens.ts";

export const apiRouter = Router();

// public
apiRouter.get("/health", (_req, res) => {
  res.json({ ok: true });
});
apiRouter.get("/help", helpHandler);
apiRouter.use(authPublic);

// everything below needs a session or an API token
apiRouter.use(authenticate);
apiRouter.use(authPrivate);
apiRouter.use(meRouter);
apiRouter.use(tokensRouter);
apiRouter.use(listsRouter);
apiRouter.use(membersRouter);
apiRouter.use(peopleRouter);
apiRouter.use(giftsRouter);
apiRouter.use(importRouter);

apiRouter.use((_req, _res, next) => {
  next(new HttpError(404, "not found"));
});
