import type { Request } from "express";
import logger from "./logger";
import { accountRef, sourceRef } from "./logFields";

export type AuditAction =
  | "auth.sign-in"
  | "auth.failed"
  | "account.delete"
  | "snippet.delete"
  | "snippet.publish"
  | "snippet.unpublish"
  | "snippet.share"
  | "snippet.import"
  | "comment.delete";

/** One line per security-relevant action: who (as a reference), from where, on what. */
export function audit(
  req: Request,
  action: AuditAction,
  details: Record<string, string | number | undefined> = {},
  uid: string | undefined = req.user?.id,
): void {
  logger.info("audit", {
    action,
    ...(uid ? { account: accountRef(uid) } : {}),
    source: sourceRef(req.ip),
    ...details,
  });
}
