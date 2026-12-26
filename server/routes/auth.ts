import type { Express } from "express";
import { z } from "zod";
import { DELETE_ACCOUNT_PHRASE } from "@shared/limits";
import { audit } from "../audit";
import { isDatabaseBusy } from "../dbErrors";
import { errorInfo } from "../logFields";
import { storage } from "../storage";
import logger from "../logger";
import { BUSY_MESSAGE, authMiddleware, forgetAccountChecks, sendAuthError, verifyCaller } from "../middleware/auth";
import { HttpError, asyncHandler, cleanDisplayName, toUserView } from "./helpers";

/** How long after a sign-in the account may be deleted. */
const RECENT_SIGN_IN_SECONDS = 10 * 60;

const deleteAccountSchema = z.object({
  confirm: z.literal(DELETE_ACCOUNT_PHRASE, { error: `confirm must be "${DELETE_ACCOUNT_PHRASE}"` }),
});

export function registerAuthRoutes(app: Express): void {
  app.post("/api/auth/user", async (req, res) => {
    // The user row is built only from a verified Firebase ID token. Fields
    // sent alongside it (uid, email, ...) are ignored.
    const idToken = req.body?.idToken;
    if (typeof idToken !== "string" || idToken === "") {
      return res.status(400).json({ message: "Missing idToken in request body" });
    }

    let decoded;
    try {
      decoded = await verifyCaller(req, idToken);
    } catch (err: unknown) {
      return sendAuthError(res, err);
    }

    try {
      const user = await storage.upsertUser({
        id: decoded.uid,
        email: decoded.email ?? null,
        displayName: cleanDisplayName(decoded.name),
        photoURL: decoded.picture ?? null,
      });
      audit(req, "auth.sign-in", {}, user.id);
      return res.status(201).json(toUserView(user));
    } catch (err: unknown) {
      logger.error("POST /api/auth/user failed", errorInfo(err));
      if (isDatabaseBusy(err)) return res.status(503).json({ message: BUSY_MESSAGE });
      return res.status(500).json({ message: "Auth + upsert failed" });
    }
  });

  app.get("/api/auth/me", authMiddleware, (req, res) => {
    res.json(toUserView(req.user!));
  });

  // Deletes the caller's data here. The client removes the Firebase account afterwards.
  app.delete(
    "/api/auth/me",
    authMiddleware,
    asyncHandler("DELETE /api/auth/me", "Failed to delete the account", async (req, res) => {
      deleteAccountSchema.parse(req.body ?? {});
      if (Date.now() / 1000 - (req.authTime ?? 0) > RECENT_SIGN_IN_SECONDS) {
        throw new HttpError(403, "Sign in again before you delete your account");
      }
      const uid = req.user!.id;
      await storage.deleteUser(uid);
      forgetAccountChecks(uid);
      audit(req, "account.delete");
      res.status(204).send();
    }),
  );
}
