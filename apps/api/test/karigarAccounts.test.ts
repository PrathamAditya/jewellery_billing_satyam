import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { newId, type HisaabDetail, type HisaabListResponse } from "@jewellery/shared";
import { createApp } from "../src/index";
import { hashPassword } from "../src/auth/password";
import { createTestDb } from "./helpers";

/** Karigar account sheet (hisaab): save, results as saved, edit with revision, void, previous account, permissions. */

let t: Awaited<ReturnType<typeof createTestDb>>;
const app = createApp({ now: () => new Date("2026-12-05T10:00:00.000Z") });
const PASSWORD = "a long test password";
const cookies: Record<string, string> = {};

function call(path: string, o: { method?: string; body?: unknown; as?: string } = {}) {
  const method = o.method ?? "GET";
  const headers: Record<string, string> = {};
  if (cookies[o.as ?? "owner"]) headers.Cookie = cookies[o.as ?? "owner"]!;
  if (method !== "GET") headers.Origin = "http://localhost";
  if (o.body !== undefined) headers["Content-Type"] = "application/json";
  return app.request(path, { method, headers, body: o.body === undefined || method === "GET" ? undefined : JSON.stringify(o.body) }, { DB: t.db });
}
const one = async <T>(sql: string, ...args: unknown[]) => t.db.prepare(sql).bind(...args).first<T>();
const count = async (sql: string, ...args: unknown[]) => (await one<{ n: number }>(sql, ...args))!.n;
const json = async <T>(res: Response) => (await res.json()) as T;
type Err = { error: string; message?: string; issues?: { field: string; message: string }[] };

async function person(username: string, role: string) {
  await t.db
    .prepare(`INSERT INTO users (id, created_at, created_by, updated_at, updated_by, username, password_hash, role, display_name)
              VALUES (?1, '2026-12-05T00:00:00.000Z', 'test', '2026-12-05T00:00:00.000Z', 'test', ?2, ?3, ?4, ?2)`)
    .bind(`u-${username}`, username, await hashPassword(PASSWORD, 1000), role)
    .run();
  const res = await call("/api/auth/login", { method: "POST", body: { username, password: PASSWORD } });
  cookies[username] = res.headers.get("set-cookie")!.split(";")[0]!;
}

let karigarId = "";
beforeAll(async () => {
  t = await createTestDb();
  await person("owner", "owner");
  await person("staff1", "staff");
  await person("viewer1", "viewer");
  const k = await json<{ karigar: { id: string } }>(await call("/api/karigar/karigars", { method: "POST", body: { name: "Test Karigar" } }));
  karigarId = k.karigar.id;
});
afterAll(() => t.dispose());

/** Satyam's example inputs. By his written rules: E 15.000, F 0.150, G 18.850, H 3.200, I 22.050 g. */
const sheet = (over: Record<string, unknown> = {}) => ({
  sheetDate: "2026-12-05",
  pctBps: 100,
  fOverrideMg: null,
  previousMg: 3_200,
  notes: null,
  given: [{ weightMg: 10_000 }, { weightMg: 20_000, separate: true }, { weightMg: 30_000 }, { weightMg: 40_000 }],
  received: [{ weightMg: 6_000 }, { weightMg: 4_000 }, { weightMg: 5_000 }, { weightMg: 20_000 }],
  box: [{ weightMg: 16_000 }, { weightMg: 25_000 }, { weightMg: 4_000 }],
  goli: [{ weightMg: 300 }, { weightMg: 200 }, { weightMg: 500 }],
  extra: [],
  totals: { A: 100_000, B: 35_000, C: 45_000, D: 1_000, E: 15_000, F: 150, G: 18_850, H: 3_200, I: 22_050 },
  ...over,
});
const post = (b: Record<string, unknown>, as = "owner") => call(`/api/karigar/karigars/${karigarId}/accounts`, { method: "POST", body: b, as });

describe("saving a sheet", () => {
  it("works the sheet out, stores A to I, and writes entries and one audit row together", async () => {
    const res = await post(sheet({ id: newId() }));
    expect(res.status).toBe(201);
    const d = await json<HisaabDetail>(res);
    expect(d.result).toMatchObject({ A: 100_000, B: 35_000, C: 45_000, D: 1_000, S: 20_000, E: 15_000, F: 150, X: 0, G: 18_850, H: 3_200, I: 22_050 });
    expect(d.revisionNo).toBe(1);
    expect(d.given.map((g) => [g.weightMg, g.separate])).toEqual([[10_000, false], [20_000, true], [30_000, false], [40_000, false]]);
    expect(d.box).toHaveLength(3);
    expect(await count("SELECT COUNT(*) AS n FROM karigar_account_entries WHERE account_id = ?1", d.id)).toBe(4 + 4 + 3 + 3);
    expect(await count("SELECT COUNT(*) AS n FROM audit_log WHERE entity = 'karigar_account' AND entity_id = ?1 AND action = 'karigar_account_create'", d.id)).toBe(1);
  });

  it("extra deductions and a typed F (Satyam's shown figures) are taken into G and I", async () => {
    const res = await post(sheet({ fOverrideMg: 1_900, extra: [{ label: "Polish", weightMg: 500 }], totals: { A: 100_000, B: 35_000, C: 45_000, D: 1_000, E: 15_000, F: 1_900, G: 16_600, H: 3_200, I: 19_800 } }));
    expect(res.status).toBe(201);
    const d = await json<HisaabDetail>(res);
    expect(d.result).toMatchObject({ F: 1_900, X: 500, G: 16_600, I: 19_800 });
    expect(d.extra).toEqual([{ label: "Polish", weightMg: 500 }]);
    expect(d.fOverrideMg).toBe(1_900);
  });

  it("refuses a screen total that is not the calculation (409) and writes nothing", async () => {
    const before = await count("SELECT COUNT(*) AS n FROM karigar_accounts");
    const res = await post(sheet({ totals: { A: 100_000, B: 35_000, C: 45_000, D: 1_000, E: 15_000, F: 150, G: 17_100, H: 3_200, I: 20_300 } }));
    expect(res.status).toBe(409);
    const b = await json<Err & { field: string }>(res);
    expect(b.error).toBe("totals_mismatch");
    expect(b.field).toBe("G");
    expect(await count("SELECT COUNT(*) AS n FROM karigar_accounts")).toBe(before);
  });

  it("a sheet needs at least one weight, valid dates and valid weights (400 with field names)", async () => {
    const empty = await post(sheet({ given: [], received: [], box: [], goli: [], extra: [], totals: { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, G: 0, H: 3_200, I: 3_200 } }));
    expect(empty.status).toBe(400);
    expect((await json<Err>(empty)).issues![0]!.message).toContain("at least one weight");
    expect((await post(sheet({ sheetDate: "05-12-2026" }))).status).toBe(400);
    expect((await post(sheet({ sheetDate: "2026-12-30" }))).status).toBe(400);
    const bad = await post(sheet({ received: [{ weightMg: 0 }] }));
    expect(bad.status).toBe(400);
    expect((await json<Err>(bad)).issues![0]!.field).toBe("received.1.weightMg");
    expect((await post(sheet({ pctBps: 10_001 }))).status).toBe(400);
  });

  it("a retry with the same id and content returns the first save; different content is 409", async () => {
    const id = newId();
    const a = await post(sheet({ id }));
    const before = await count("SELECT COUNT(*) AS n FROM karigar_accounts");
    const b = await post(sheet({ id }));
    expect(b.status).toBe(200);
    expect((await json<HisaabDetail>(b)).id).toBe((await json<HisaabDetail>(a)).id);
    expect(await count("SELECT COUNT(*) AS n FROM karigar_accounts")).toBe(before);
    const c = await post(sheet({ id, notes: "different", totals: sheet().totals }));
    expect(c.status).toBe(409);
    expect((await json<Err>(c)).error).toBe("id_conflict");
  });

  it("an unknown karigar is 404", async () => {
    const res = await call(`/api/karigar/karigars/${newId()}/accounts`, { method: "POST", body: sheet() });
    expect(res.status).toBe(404);
  });
});

describe("list and the previous account", () => {
  it("lists newest first, and previousMg is the I of the latest sheet that is not void", async () => {
    const k2 = (await json<{ karigar: { id: string } }>(await call("/api/karigar/karigars", { method: "POST", body: { name: "Second Karigar" } }))).karigar.id;
    const make = (date: string, given: number, i: number) =>
      call(`/api/karigar/karigars/${k2}/accounts`, {
        method: "POST",
        body: sheet({ sheetDate: date, previousMg: 0, given: [{ weightMg: given }], received: [], box: [], goli: [], totals: { A: given, B: 0, C: 0, D: 0, E: 0, F: 0, G: i, H: 0, I: i } }),
      });
    expect((await call(`/api/karigar/karigars/${k2}/accounts`)).status).toBe(200);
    expect((await json<HisaabListResponse>(await call(`/api/karigar/karigars/${k2}/accounts`))).previousMg).toBe(0);
    expect((await make("2026-12-01", 5_000, 5_000)).status).toBe(201);
    const later = await json<HisaabDetail>(await make("2026-12-04", 7_000, 7_000));
    let list = await json<HisaabListResponse>(await call(`/api/karigar/karigars/${k2}/accounts`));
    expect(list.items.map((i) => i.sheetDate)).toEqual(["2026-12-04", "2026-12-01"]);
    expect(list.previousMg).toBe(7_000);
    await call(`/api/karigar/accounts/${later.id}/void`, { method: "POST", body: { reason: "Wrong karigar" } });
    list = await json<HisaabListResponse>(await call(`/api/karigar/karigars/${k2}/accounts`));
    expect(list.previousMg).toBe(5_000);
    expect(list.items[0]!.voidedAt).not.toBeNull();
  });
});

describe("editing keeps the earlier version", () => {
  it("needs the version and a reason; a stale version is 409", async () => {
    const d = await json<HisaabDetail>(await post(sheet()));
    const edited = sheet({ received: [{ weightMg: 6_000 }, { weightMg: 4_000 }, { weightMg: 5_000 }, { weightMg: 25_000 }], totals: { A: 100_000, B: 40_000, C: 45_000, D: 1_000, E: 20_000, F: 200, G: 13_800, H: 3_200, I: 17_000 } });
    const put = (b: Record<string, unknown>) => call(`/api/karigar/accounts/${d.id}`, { method: "PUT", body: b });
    expect((await put(edited)).status).toBe(400);
    expect((await put({ ...edited, expectedRevision: 1 })).status).toBe(400);
    const ok = await put({ ...edited, expectedRevision: 1, reason: "Karigar brought 5 g more" });
    expect(ok.status).toBe(200);
    const d2 = await json<HisaabDetail>(ok);
    expect(d2.revisionNo).toBe(2);
    expect(d2.result).toMatchObject({ B: 40_000, E: 20_000, F: 200, G: 13_800, I: 17_000 });
    expect(d2.received.map((e) => e.weightMg)).toEqual([6_000, 4_000, 5_000, 25_000]);
    // The earlier version is still readable, as it was saved.
    const old = await json<HisaabDetail>(await call(`/api/karigar/accounts/${d.id}?revision=1`));
    expect(old.isEarlierVersion).toBe(true);
    expect(old.result.I).toBe(22_050);
    expect(old.received.map((e) => e.weightMg)).toEqual([6_000, 4_000, 5_000, 20_000]);
    expect(await count("SELECT COUNT(*) AS n FROM karigar_account_entries WHERE account_id = ?1", d.id)).toBe(14 + 14);
    expect(await count("SELECT COUNT(*) AS n FROM audit_log WHERE entity_id = ?1 AND action = 'karigar_account_update'", d.id)).toBe(1);
    const stale = await put({ ...edited, expectedRevision: 1, reason: "again" });
    expect(stale.status).toBe(409);
    expect((await json<Err>(stale)).error).toBe("stale_revision");
  });

  it("the stored results are read back as saved, not recomputed", async () => {
    const d = await json<HisaabDetail>(await post(sheet()));
    await t.db.prepare("UPDATE karigar_account_entries SET weight_mg = 1 WHERE account_id = ?1 AND kind = 'goli' AND sort_no = 1").bind(d.id).run().catch(() => undefined);
    const again = await json<HisaabDetail>(await call(`/api/karigar/accounts/${d.id}`));
    expect(again.result.I).toBe(22_050);
  });
});

describe("voiding and never deleting", () => {
  it("a void needs a reason, keeps the sheet, and blocks edits and a second void", async () => {
    const d = await json<HisaabDetail>(await post(sheet()));
    expect((await call(`/api/karigar/accounts/${d.id}/void`, { method: "POST", body: { reason: "" } })).status).toBe(400);
    const v = await call(`/api/karigar/accounts/${d.id}/void`, { method: "POST", body: { reason: "Entered twice" } });
    expect(v.status).toBe(200);
    const voided = await json<HisaabDetail>(v);
    expect(voided.voidedAt).not.toBeNull();
    expect(voided.voidReason).toBe("Entered twice");
    expect(voided.result.I).toBe(22_050);
    expect((await call(`/api/karigar/accounts/${d.id}/void`, { method: "POST", body: { reason: "again again" } })).status).toBe(409);
    const put = await call(`/api/karigar/accounts/${d.id}`, { method: "PUT", body: { ...sheet(), expectedRevision: 1, reason: "late change" } });
    expect(put.status).toBe(409);
    expect((await json<Err>(put)).error).toBe("voided");
    expect(await count("SELECT COUNT(*) AS n FROM audit_log WHERE entity_id = ?1 AND action = 'karigar_account_void'", d.id)).toBe(1);
  });

  it("the database refuses to delete a sheet or its entries, or to change an entry", async () => {
    const d = await json<HisaabDetail>(await post(sheet()));
    await expect(t.db.prepare("DELETE FROM karigar_accounts WHERE id = ?1").bind(d.id).run()).rejects.toThrow(/never deleted|voided/);
    await expect(t.db.prepare("DELETE FROM karigar_account_entries WHERE account_id = ?1").bind(d.id).run()).rejects.toThrow(/never deleted/);
    await expect(t.db.prepare("UPDATE karigar_account_entries SET weight_mg = 5 WHERE account_id = ?1").bind(d.id).run()).rejects.toThrow(/never changed/);
  });
});

describe("permissions", () => {
  it("staff and viewers can read but not save, edit or void; every route needs a login", async () => {
    const d = await json<HisaabDetail>(await post(sheet()));
    for (const who of ["staff1", "viewer1"]) {
      expect((await call(`/api/karigar/karigars/${karigarId}/accounts`, { as: who })).status).toBe(200);
      expect((await call(`/api/karigar/accounts/${d.id}`, { as: who })).status).toBe(200);
    }
    expect((await post(sheet(), "viewer1")).status).toBe(403);
    expect((await call(`/api/karigar/accounts/${d.id}`, { method: "PUT", body: { ...sheet(), expectedRevision: 1, reason: "no" }, as: "viewer1" })).status).toBe(403);
    expect((await call(`/api/karigar/accounts/${d.id}/void`, { method: "POST", body: { reason: "nope" }, as: "viewer1" })).status).toBe(403);
    delete cookies.nobody;
    for (const [method, path] of [["GET", `/api/karigar/karigars/${karigarId}/accounts`], ["POST", `/api/karigar/karigars/${karigarId}/accounts`], ["GET", `/api/karigar/accounts/${d.id}`], ["PUT", `/api/karigar/accounts/${d.id}`], ["POST", `/api/karigar/accounts/${d.id}/void`]] as const) {
      expect((await call(path, { method, body: {}, as: "nobody" })).status, `${method} ${path}`).toBe(401);
    }
  });
});
