import { Suspense, lazy, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { healthResponseSchema } from "@jewellery/shared";
import AccountMenu from "./AccountMenu";
import Login from "./Login";
import { AuthProvider, useAuth } from "./auth";
import { usePath } from "./router";
import CustomerList from "./customers/CustomerList";
import CustomerPage from "./customers/CustomerPage";
import { EditCustomerPage, NewCustomerPage, PickerDemoPage } from "./customers/pages";
import CalculatorPage from "./calculator/CalculatorPage";
import AverageRatePage from "./calculator/AverageRatePage";
import QuickCreatePage from "./quick/QuickCreatePage";
import InvoiceList from "./invoice/InvoiceList";
import InvoicePage from "./invoice/InvoicePage";
import { EditInvoicePage, NewInvoicePage } from "./invoice/pages";
import RatesPage from "./rates/RatesPage";
import TodayRates from "./rates/TodayRates";
import SettingsPage from "./settings/SettingsPage";
import UsersPage from "./users/UsersPage";
import PaymentsPage from "./payments/PaymentsPage";
import AuditPage from "./audit/AuditPage";
import IntegrityPage from "./integrity/IntegrityPage";
import CashClosingPage from "./cash/CashClosingPage";
import PaymentPage from "./payments/PaymentPage";
import OrdersPage from "./orders/OrdersPage";
import OutstandingPage from "./ledger/OutstandingPage";
import CreditNotesPage from "./creditNotes/CreditNotesPage";
import CreditNotePage from "./creditNotes/CreditNotePage";
import OrderPage from "./orders/OrderPage";
import DashboardPanel from "./dashboard/DashboardPanel";
import ReportsPage from "./reports/ReportsPage";
import { NewOldGoldPage, OldGoldListPage, OldGoldPage } from "./oldgold/OldGoldPages";
import InventoryListPage from "./inventory/InventoryListPage";
import { InventoryItemPage, NewInventoryItemPage } from "./inventory/InventoryItemPages";
import InventoryTypesPage from "./inventory/InventoryTypesPage";
import { BulkItemPage, BulkListPage } from "./inventory/BulkPages";
import { LocationStockPage, LocationsPage } from "./inventory/LocationPages";
import { NewPurchasePage, PurchasePage, PurchasesListPage } from "./inventory/PurchasePages";
import { ReconciliationPage, ReconciliationsPage } from "./inventory/ReconciliationPages";
import { JobPage, KarigarListPage, KarigarPage, NewJobPage } from "./karigar/KarigarPages";
import { HisaabRoute } from "./karigar/HisaabPages";
import ForcePasswordChange from "./ForcePasswordChange";
import BusinessBanner from "./settings/BusinessBanner";
import ThemeToggle from "./ThemeToggle";
import RemindersPanel from "./orders/RemindersPanel";
import { useReminders } from "./orders/useReminders";
import { applyTheme, currentTheme } from "./theme";

// The print views carry the print fonts and stylesheet, so they load only when a print page is opened (spec 014 R3).
const PrintRoute = lazy(() => import("./print/PrintPages").then((m) => ({ default: m.PrintRoute })));

type ApiStatus = "checking" | "ok" | "unreachable";

function isHealthy(body: unknown): boolean {
  const parsed = healthResponseSchema.safeParse(body);
  return parsed.success && parsed.data.status === "ok" && parsed.data.db === "ok";
}

function Home() {
  const { can } = useAuth();
  const [status, setStatus] = useState<ApiStatus>("checking");

  useEffect(() => {
    fetch("/api/health")
      .then((res) => res.json())
      .then((body) => setStatus(isHealthy(body) ? "ok" : "unreachable"))
      .catch(() => setStatus("unreachable"));
  }, []);

  return (
    <div className="flex flex-col items-center gap-2 py-8">
      <div className="w-full max-w-xl mb-8">
        <BusinessBanner />
        <TodayRates />
      </div>
      {can("advances.view") && (
        <div className="w-full max-w-3xl mb-8">
          <RemindersPanel />
        </div>
      )}
      {/* Spec 030: read-only dashboard, shown only to users with dashboard.view. */}
      {can("dashboard.view") && (
        <div className="w-full mb-8">
          <DashboardPanel />
        </div>
      )}
      <h1 className="text-3xl font-semibold">Jewellery Billing</h1>
      <p className="text-stone-600">
        API status:{" "}
        <span className={status === "ok" ? "text-green-700" : status === "checking" ? "" : "text-red-700"}>
          {status === "ok" ? "ok" : status === "checking" ? "checking..." : "API unreachable"}
        </span>
      </p>
    </div>
  );
}

function Page({ path, meId }: { path: string; meId: string }) {
  const parts = path.split("/").filter(Boolean);
  if (parts[0] === "customers") {
    if (parts.length === 1) return <CustomerList />;
    if (parts[1] === "new") return <NewCustomerPage />;
    if (parts[2] === "edit") return <EditCustomerPage id={parts[1]!} />;
    return <CustomerPage id={parts[1]!} />;
  }
  if (parts[0] === "invoices") {
    if (parts.length === 1) return <InvoiceList />;
    if (parts[1] === "new") return <NewInvoicePage />;
    if (parts[2] === "edit") return <EditInvoicePage id={parts[1]!} />;
    return <InvoicePage id={parts[1]!} />;
  }
  if (parts[0] === "rates") return <RatesPage />;
  if (parts[0] === "old-gold") {
    if (parts[1] === "new") return <NewOldGoldPage />;
    return parts[1] ? <OldGoldPage id={parts[1]} /> : <OldGoldListPage />;
  }
  if (parts[0] === "outstanding") return <OutstandingPage />;
  if (parts[0] === "credit-notes") return parts[1] ? <CreditNotePage id={parts[1]} /> : <CreditNotesPage />;
  if (parts[0] === "orders") return parts[1] ? <OrderPage id={parts[1]} /> : <OrdersPage />;
  if (parts[0] === "payments") return parts[1] ? <PaymentPage id={parts[1]} /> : <PaymentsPage />;
  if (parts[0] === "reports") return <ReportsPage />;
  if (parts[0] === "inventory") {
    if (parts[1] === "items" && parts[2]) return <InventoryItemPage id={parts[2]} />;
    if (parts[1] === "new") return <NewInventoryItemPage />;
    if (parts[1] === "types") return <InventoryTypesPage />;
    if (parts[1] === "purchases") {
      if (parts[2] === "new") return <NewPurchasePage />;
      return parts[2] ? <PurchasePage id={parts[2]} /> : <PurchasesListPage />;
    }
    if (parts[1] === "locations") return parts[2] ? <LocationStockPage id={parts[2]} /> : <LocationsPage />;
    if (parts[1] === "bulk") return parts[2] ? <BulkItemPage id={parts[2]} /> : <BulkListPage />;
    if (parts[1] === "reconciliations") return parts[2] ? <ReconciliationPage id={parts[2]} /> : <ReconciliationsPage />;
    return <InventoryListPage />;
  }
  // Spec 023: karigar job work. The new-job form takes ?karigar=<id> in the hash query.
  if (parts[0] === "karigar") {
    if (parts[1] === "jobs" && parts[2]?.startsWith("new")) return <NewJobPage />;
    if (parts[1] === "jobs" && parts[2]) return <JobPage id={parts[2]} />;
    if (parts[1] && parts[2] === "hisaab") return <HisaabRoute karigarId={parts[1]} rest={parts.slice(3)} />;
    if (parts[1]) return <KarigarPage id={parts[1]} />;
    return <KarigarListPage />;
  }
  if (parts[0] === "settings") return <SettingsPage />;
  if (parts[0] === "users") return <UsersPage me={meId} />;
  if (parts[0] === "audit") return <AuditPage />;
  if (parts[0] === "integrity") return <IntegrityPage />;
  if (parts[0] === "cash-closing") return <CashClosingPage />;
  if (parts[0] === "calculator") return <CalculatorPage />;
  if (parts[0] === "average-rate") return <AverageRatePage />;
  if (parts[0] === "new" && parts.length === 1) return <QuickCreatePage />;
  if (parts[0] === "picker-demo") return <PickerDemoPage />;
  return <Home />;
}

function Shell() {
  const path = usePath();
  const { can, user } = useAuth();
  // Print views are always light (spec 014 R6); the chosen screen theme comes back when leaving them.
  const onPrint = path.startsWith("/print/");
  if (onPrint) applyTheme("light");
  useLayoutEffect(() => applyTheme(onPrint ? "light" : currentTheme()), [onPrint]);
  // Spec 016b R10: the count of deliveries due soon, refreshed whenever the screen changes. Before the print early return, so the hooks stay in the same order.
  const reminders = useReminders(!onPrint && can("advances.view"), path);
  const reminderCount = reminders?.count ?? 0;
  // Print views show only the document, with no app header (spec 014 R1).
  if (path.startsWith("/print/")) {
    return (
      <Suspense fallback={<main className="p-6 text-stone-500">Loading...</main>}>
        <PrintRoute path={path} />
      </Suspense>
    );
  }
  const inCustomers = path.startsWith("/customers");
  const inRates = path.startsWith("/rates");
  const inInvoices = path.startsWith("/invoices");
  const inSettings = path.startsWith("/settings");
  const inPayments = path.startsWith("/payments");
  const inOrders = path.startsWith("/orders");
  const inOldGold = path.startsWith("/old-gold");
  const inCalculator = path.startsWith("/calculator");
  const inAudit = path.startsWith("/audit");
  const inCash = path.startsWith("/cash-closing");
  const link = (href: string, label: ReactNode, active: boolean, extra = "") => (
    <a href={href} className={`px-2 sm:px-3 py-1.5 rounded-lg text-sm whitespace-nowrap ${extra} ${active ? "bg-stone-900 text-white" : "text-stone-700 hover:bg-stone-100"}`}>
      {label}
    </a>
  );
  const wide =
    path === "/invoices/new" ||
    /^\/invoices\/[^/]+\/edit$/.test(path) ||
    path === "/calculator" ||
    path === "/old-gold/new";
  return (
    <div className="min-h-screen bg-stone-50 text-stone-900 flex flex-col">
      <header className="flex items-center justify-between gap-2 px-2 sm:px-4 py-3 bg-white border-b border-stone-200">
        <nav className="flex items-center gap-1 sm:gap-2 min-w-0 overflow-x-auto">
          <span className="font-semibold mr-2 max-sm:hidden">Jewellery Billing</span>
          {link("#/", "Home", path === "/")}
          {(can("invoices.create") || can("payments.create") || can("oldgold.create")) && link("#/new", "+ New", path === "/new")}
          {can("invoices.view") && link("#/invoices", "Invoices", inInvoices)}
          {can("customers.view") && link("#/customers", "Customers", inCustomers)}
          {can("payments.view") && link("#/payments", "Payments", inPayments)}
          {can("advances.view") && link("#/orders", <>Orders{reminderCount > 0 && <span className="ml-1.5 inline-block min-w-5 px-1.5 rounded-full bg-amber-500 text-white text-xs text-center" aria-label={`${reminderCount} deliveries due soon`}>{reminderCount}</span>}</>, inOrders)}
          {can("ledger.view") && link("#/outstanding", "Outstanding", path.startsWith("/outstanding"))}
          {can("invoices.view") && link("#/credit-notes", "Credit notes", path.startsWith("/credit-notes"))}
          {can("reports.view") && link("#/reports", "Reports", path.startsWith("/reports"))}
          {can("oldgold.view") && link("#/old-gold", "Old gold", inOldGold)}
          {can("payments.view") && link("#/cash-closing", "Cash closing", inCash)}
          {can("inventory.view") && link("#/inventory", "Inventory", path.startsWith("/inventory"))}
          {can("karigar.view") && link("#/karigar", "Karigars", path.startsWith("/karigar"))}
          {can("rates.view") && link("#/rates", "Rates", inRates)}
          {can("invoices.view") && link("#/calculator", "Calculator", inCalculator, "max-md:hidden")}
          {can("invoices.view") && link("#/average-rate", "Average rate", path.startsWith("/average-rate"))}
          {can("settings.view") && link("#/settings", "Settings", inSettings)}
          {can("users.manage") && link("#/users", "People", path.startsWith("/users"))}
          {can("audit.view") && link("#/audit", "Audit", inAudit)}
        </nav>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <AccountMenu />
        </div>
      </header>
      <main className={`flex-1 w-full ${wide ? "max-w-[92rem]" : "max-w-5xl"} mx-auto p-4`}>
        <Page path={path} meId={user?.id ?? ""} />
      </main>
    </div>
  );
}

function Gate() {
  const { user } = useAuth();
  const path = usePath();
  useLayoutEffect(() => {
    if (path.startsWith("/print/")) applyTheme("light");
  }, [path]);
  if (user === undefined) {
    return <main className="min-h-screen bg-stone-50 flex items-center justify-center text-stone-500">Loading...</main>;
  }
  if (user && user.mustChangePassword) return <ForcePasswordChange />;
  return user ? <Shell /> : <Login />;
}

export default function App() {
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  );
}
