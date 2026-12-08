import { Hono } from "hono";
import type { HealthResponse } from "@jewellery/shared";
import type { AppEnv } from "./env";
import { enforcePermissions, originCheck, requireSession } from "./auth/middleware";
import { authRoutes } from "./auth/routes";
import { customerRoutes } from "./customers/routes";
import { invoiceRoutes } from "./invoices/routes";
import { roleRoutes, userRoutes } from "./users/routes";
import { allocationRoutes, paymentRoutes } from "./payments/routes";
import { customerAdvances, orderRoutes, refundRoutes } from "./orders/routes";
import { oldGoldRoutes } from "./oldgold/routes";
import { settlementRoutes } from "./settlement/routes";
import { paymentRefundRoutes, refundVoucherRoutes } from "./refunds/routes";
import { ledgerRoutes, openingRoutes } from "./ledger/routes";
import { rateRoutes } from "./rates/routes";
import { settingsRoutes } from "./settings/routes";
import { creditNoteRoutes, creditReversalRoutes } from "./creditNotes/routes";
import { dashboardRoutes } from "./dashboard/routes";
import { reportRoutes } from "./reports/routes";
import { auditRoutes } from "./audit/routes";
import { cashClosingRoutes } from "./cashClosing/routes";
import { inventoryRoutes } from "./inventory/routes";
import { bulkRoutes } from "./inventory/bulk";
import { locationRoutes } from "./inventory/locations";
import { purchaseRoutes } from "./inventory/purchases";
import { integrityRoutes } from "./integrity/routes";
import { reconciliationRoutes } from "./inventory/reconciliation";
import { karigarRoutes } from "./karigar/routes";
import { karigarAccountRoutes } from "./karigar/accounts";
import { orderItemRoutes } from "./orders/items";

/** `now` is injectable so tests can move the clock (sessions expire, rate limits reset). */
export function createApp(opts: { now?: () => Date } = {}) {
  const clock = opts.now ?? (() => new Date());
  const app = new Hono<AppEnv>();

  app.use("/api/*", async (c, next) => {
    c.set("now", clock());
    await next();
  });
  app.use("/api/*", originCheck);
  app.use("/api/*", requireSession);
  app.use("/api/*", enforcePermissions(() => app.routes.filter((r) => r.method !== "ALL" && !r.path.includes("*"))));

  app.get("/api/health", async (c) => {
    let db: HealthResponse["db"] = "ok";
    try {
      await c.env.DB.prepare("SELECT 1").first();
    } catch {
      db = "error";
    }
    const body: HealthResponse = {
      status: db === "ok" ? "ok" : "degraded",
      service: "jewellery-billing",
      db,
      time: clock().toISOString(),
    };
    return c.json(body, db === "ok" ? 200 : 503);
  });

  app.route("/api/auth", authRoutes);
  app.route("/api/customers", customerRoutes);
  app.route("/api/rates", rateRoutes);
  app.route("/api/settings", settingsRoutes);
  app.route("/api/invoices", invoiceRoutes);
  app.route("/api/users", userRoutes);
  app.route("/api/roles", roleRoutes);
  app.route("/api/payments", paymentRoutes);
  app.route("/api/allocations", allocationRoutes);
  // Item and reminder routes first, so "/api/orders/reminders" is not read as an order id.
  app.route("/api/orders", orderItemRoutes);
  app.route("/api/orders", orderRoutes);
  app.route("/api/refunds", refundRoutes);
  app.route("/api/refunds", refundVoucherRoutes);
  app.route("/api/payments", paymentRefundRoutes);
  app.route("/api/old-gold", oldGoldRoutes);
  app.route("/api/invoices", settlementRoutes);
  app.route("/api/opening-balances", openingRoutes);
  app.route("/api/credit-notes", creditNoteRoutes);
  app.route("/api/credit-notes", creditReversalRoutes);
  app.route("/api/inventory/purchases", purchaseRoutes);
  app.route("/api/inventory/reconciliations", reconciliationRoutes);
  app.route("/api/inventory/bulk", bulkRoutes);
  app.route("/api/inventory", inventoryRoutes);
  app.route("/api/inventory", locationRoutes);
  app.route("/api/", ledgerRoutes);
  app.route("/api/dashboard", dashboardRoutes);
  app.route("/api/reports", reportRoutes);
  app.route("/api/audit", auditRoutes);
  app.route("/api/cash-closing", cashClosingRoutes);
  app.route("/api/integrity", integrityRoutes);
  app.route("/api/karigar", karigarRoutes);
  app.route("/api/karigar", karigarAccountRoutes);
  app.get("/api/customers/:id/advances", async (c) => c.json({ items: await customerAdvances(c.env.DB, c.req.param("id")) }));

  app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));
  return app;
}

export default createApp();
