import type { RequestHandler } from "express";

// Only the API contract fixtures use this adapter. The bundled Worker tests
// exercise actual email verification and cookies through the production entry.
export const fixtureUser: RequestHandler = (req, res, next) => {
  const key = req.get("X-Test-User");
  if (!key) {
    res.sendStatus(401);
    return;
  }
  if (!["a", "b", "me", "old", "other", "importer"].includes(key)) {
    res.sendStatus(403);
    return;
  }
  const id = key === "a" ? "me" : key === "b" ? "other" : key;
  res.locals.user = { id, email: id + "@test" };
  next();
};
