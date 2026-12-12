// backend/src/routes/notifications.ts
// Tenant-scoped in-app notifications & preferences API (Item 5).

import type { Express, Request, Response } from "express";
import { z } from "zod";
import { authenticate, resolveActor } from "../domains/tenant/auth";
import { toErrorResponse, AppError } from "../platform/errors";
import { applyCursorPagination, setPaginationHeaders, validateAllowedQueryParams } from "../platform/pagination";
import {
  NOTIFICATION_EVENT_TYPES,
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  getNotificationPreferences,
  updateNotificationPreferences
} from "../domains/notifications";
import { getHeader, parseLimit } from "./helpers";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const UpdatePreferencesBody = z
  .object({
    preferences: z
      .array(
        z
          .object({
            eventType: z.enum(NOTIFICATION_EVENT_TYPES),
            inAppEnabled: z.boolean(),
            emailEnabled: z.boolean().optional()
          })
          .strict()
      )
      .min(1)
      .max(NOTIFICATION_EVENT_TYPES.length)
  })
  .strict();

export function registerNotificationRoutes(app: Express): void {
  app.get("/api/v2/notifications", async (req: Request, res: Response) => {
    try {
      validateAllowedQueryParams(req, ["limit", "cursor", "unreadOnly"]);
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const limit = parseLimit(req, 50, 200);
      const unreadOnlyRaw = typeof req.query.unreadOnly === "string" ? req.query.unreadOnly.trim().toLowerCase() : "";
      if (unreadOnlyRaw && unreadOnlyRaw !== "true" && unreadOnlyRaw !== "false") {
        throw new AppError("VALIDATION", "Query parameter 'unreadOnly' must be 'true' or 'false'.");
      }

      const { items, unreadCount } = await listNotifications(who.tenantId, actor.principalId, {
        unreadOnly: unreadOnlyRaw === "true"
      });
      const page = applyCursorPagination(items, {
        cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
        limit,
        getKey: (n) => n.id
      });
      setPaginationHeaders(res, page);
      res.status(200).json({
        items: page.items,
        unreadCount,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore
      });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/notifications/:id/read", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const id = String(req.params.id);
      if (!UUID_RE.test(id)) {
        throw new AppError("NOT_FOUND", "Notification not found.");
      }
      const out = await markNotificationRead(who.tenantId, actor.principalId, id);
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.post("/api/v2/notifications/read-all", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const out = await markAllNotificationsRead(who.tenantId, actor.principalId);
      res.status(200).json(out);
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.get("/api/v2/account/notification-preferences", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const preferences = await getNotificationPreferences(who.tenantId, actor.principalId);
      res.status(200).json({ preferences });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });

  app.put("/api/v2/account/notification-preferences", async (req: Request, res: Response) => {
    try {
      const who = await authenticate(getHeader(req, "authorization"));
      const actor = await resolveActor(who.tenantId, who.subject, new Date(), who.role);
      const body = UpdatePreferencesBody.parse(req.body);
      const preferences = await updateNotificationPreferences(who.tenantId, actor.principalId, body.preferences);
      res.status(200).json({ preferences });
    } catch (err) {
      toErrorResponse(err, res);
    }
  });
}
