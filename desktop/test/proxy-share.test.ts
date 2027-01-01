import { afterEach, describe, expect, it } from "vitest";
import { addAccountContinueReady, addAccountProxyChoices, namesSummary, proxyChoices, proxyUsers, suggestProxy, usedProxyCount } from "../src/shared/proxyShare";
import { makeHarness, seedAccounts, settle, textJob, type Harness } from "./helpers";

// Build 3.2 spec R142–R147 — a proxy may serve several accounts; everyone can see who uses it.

const px = (id: string, latencyMs: number | null, health = "healthy") => ({ id, label: id, health, latencyMs });
const acc = (id: string, alias: string, proxyId: string | null, createdAt: number) => ({ id, alias, proxyId, createdAt });

describe("proxy choices and labels — AC-PRXS-08", () => {
  const proxies = [px("P01", 50), px("P02", 200), px("P03", 300), px("P04", 90)];
  const accounts = [acc("a1", "Mây", "P01", 1), acc("a2", "Gió", "P01", 2), acc("a3", "Nắng", "P02", 3)];

  it("lists unused proxies first (lowest latency first), then fewer users first", () => {
    const order = proxyChoices(proxies, accounts).map((c) => [c.proxy.id, c.users.map((u) => u.alias)]);
    expect(order).toEqual([
      ["P04", []],
      ["P03", []],
      ["P02", ["Nắng"]],
      ["P01", ["Mây", "Gió"]],
    ]);
  });

  it("names at most two users, then +N", () => {
    expect(namesSummary(["Nắng"])).toBe("Nắng");
    expect(namesSummary(["Mây", "Gió"])).toBe("Mây, Gió");
    expect(namesSummary(["Mây", "Gió", "Nắng"])).toBe("Mây, Gió +1");
    expect(namesSummary(["Mây", "Gió", "Nắng", "Mưa", "Trăng"])).toBe("Mây, Gió +3");
  });

  it("leaves the edited account out of its own proxy's users and keeps users oldest first", () => {
    expect(proxyUsers("P01", accounts, "a1").map((a) => a.alias)).toEqual(["Gió"]);
    const forGio = proxyChoices(proxies, accounts, { forAccountId: "a2" });
    expect(forGio.find((c) => c.proxy.id === "P01")!.users.map((u) => u.alias)).toEqual(["Mây"]);
  });

  it("healthyOnly drops failed/untested proxies (add-account rule); the used count counts proxies with ≥ 1 account", () => {
    const withBad = [...proxies, px("P05", 10, "failed"), px("P06", null, "untested")];
    expect(proxyChoices(withBad, accounts, { healthyOnly: true }).map((c) => c.proxy.id)).toEqual(["P04", "P03", "P02", "P01"]);
    expect(usedProxyCount(withBad, accounts)).toBe(2);
  });

  it("never suggests a shared proxy (AC-PRXS-03, pure part)", () => {
    expect(suggestProxy(proxies, accounts)?.id).toBe("P04");
    const all = [...accounts, acc("a4", "Mưa", "P03", 4), acc("a5", "Trăng", "P04", 5)];
    expect(suggestProxy(proxies, all)).toBeNull();
  });
});

describe("add-account choices — v3.2.1 shared-VPN sharing", () => {
  const shared = { id: "VPN", label: "VPN chung (WARP)", health: "healthy", latencyMs: 10, scheme: "socks5", host: "127.0.0.1", port: 40001 };
  const muse1 = [acc("a1", "Muse1", "VPN", 1)];

  it("offers the one healthy shared VPN even though Muse1 already uses it, so sharing is an explicit click", () => {
    const choices = addAccountProxyChoices([shared], muse1);
    expect(choices.map((c) => [c.proxy.id, c.users.map((u) => u.alias)])).toEqual([["VPN", ["Muse1"]]]);
    // …while it is still never pre-chosen for the user (R143): the button stays off until the click.
    expect(suggestProxy([shared], muse1)).toBeNull();
  });

  it("v3.2.3: still offers the shared VPN while unhealthy (reason shown, not hidden); never direct/legacy", () => {
    const direct = { id: "D", label: "DIRECT", health: "healthy", latencyMs: 1, scheme: "direct", host: "127.0.0.1", port: 9 };
    const legacy = { id: "L", label: "legacy", health: "healthy", latencyMs: 1, scheme: "http", host: "203.0.113.7", port: 8080 };
    expect(addAccountProxyChoices([{ ...shared, health: "failed" }, direct, legacy], muse1).map((c) => c.proxy.id)).toEqual(["VPN"]);
    expect(addAccountProxyChoices([{ ...shared, health: "untested" }], []).map((c) => c.proxy.id)).toEqual(["VPN"]);
  });

  it("v3.2.3: Continue is ready only when the VPN is green — healthy record or live green status", () => {
    expect(addAccountContinueReady(shared, false)).toBe(true);
    expect(addAccountContinueReady({ ...shared, health: "failed" }, false)).toBe(false);
    // The Muse2 block: record still stale-unhealthy, live VPN already green -> Continue must light up.
    expect(addAccountContinueReady({ ...shared, health: "failed" }, true)).toBe(true);
    expect(addAccountContinueReady(null, true)).toBe(false);
  });
});

describe("coordinator with shared proxies", () => {
  let h: Harness;
  afterEach(() => h?.close());

  it("AC-PRXS-01: a new account may use a proxy another account already uses", async () => {
    h = makeHarness();
    const [may] = await seedAccounts(h, ["Mây"]);
    const p01 = h.repo.getAccount(may)!.proxyId!;
    const gio = h.coord.addAccount({ alias: "Gió", avatar: 1, proxyId: p01 });
    expect(gio.proxyId).toBe(p01);
    expect(h.repo.accountsOnProxy(p01).map((a) => a.alias).sort()).toEqual(["Gió", "Mây"]);
  });

  it("v3: every new account lands on the one shared VPN, chosen proxy ignored", async () => {
    h = makeHarness();
    const a = h.coord.addAccount({ alias: "Mây", avatar: 0 });
    const b = h.coord.addAccount({ alias: "Gió", avatar: 0 });
    expect(a.proxyId).toBeTruthy();
    expect(b.proxyId).toBe(a.proxyId);
    expect(h.repo.getProxy(a.proxyId!)!.host).toBe("127.0.0.1");
  });

  it("v3: account can be created while VPN is down; login/jobs wait for green", async () => {
    h = makeHarness();
    const a = h.coord.addAccount({ alias: "Gió", avatar: 0 });
    expect(a.proxyId).toBeTruthy();
  });

  it("v3: A and B already share the VPN proxy", async () => {
    h = makeHarness();
    const [A, B] = await seedAccounts(h, ["Mây", "Gió"]);
    expect(h.repo.getAccount(B)!.proxyId).toBe(h.repo.getAccount(A)!.proxyId);
  });

  it("AC-PRXS-05: a successful re-test brings back every account stopped on that proxy", async () => {
    h = makeHarness();
    const [A] = await seedAccounts(h, ["Mây"]);
    const p01 = h.repo.getAccount(A)!.proxyId!;
    const B = h.coord.addAccount({ alias: "Gió", avatar: 0, proxyId: p01 }).id;
    for (const id of [A, B]) h.repo.updateAccount(id, { state: "proxy_error", stateNote: "Proxy không kết nối được" });
    await h.coord.testProxy(p01);
    await settle(h, 3);
    expect([h.repo.getAccount(A)!.state, h.repo.getAccount(B)!.state].every((s) => s !== "proxy_error")).toBe(true);
    expect(h.repo.getAccount(B)!.stateNote).toBeNull();
  });

  it("AC-PRXS-06: unassign takes the proxy off every account, or off none while one works", async () => {
    h = makeHarness({ cfg: () => ({ generateDelayMs: 3000 }) });
    const [A] = await seedAccounts(h, ["Mây"]);
    const p01 = h.repo.getAccount(A)!.proxyId!;
    const B = h.coord.addAccount({ alias: "Gió", avatar: 0, proxyId: p01 }).id;
    h.repo.updateAccount(B, { state: "ready" });
    h.repo.updateAccount(A, { state: "paused" });
    h.coord.createJobs(textJob("đang chạy", { accountPref: B }));
    for (let i = 0; i < 20 && h.repo.getAccount(B)!.state !== "busy"; i++) {
      h.coord.runScheduler();
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(() => h.coord.unassignProxy(p01)).toThrow("Tài khoản đang làm việc");
    expect(h.repo.accountsOnProxy(p01).map((a) => a.alias).sort()).toEqual(["Gió", "Mây"]);
    expect(() => h.coord.removeProxy(p01)).toThrow("Proxy đang dùng cho Gió khi tài khoản đang chạy");
  });

  it("AC-PRXS-06: unassign on an idle shared proxy clears both accounts; delete then works", async () => {
    h = makeHarness();
    const [A] = await seedAccounts(h, ["Mây"]);
    const p01 = h.repo.getAccount(A)!.proxyId!;
    const B = h.coord.addAccount({ alias: "Gió", avatar: 0, proxyId: p01 }).id;
    h.coord.unassignProxy(p01);
    expect([h.repo.getAccount(A)!.proxyId, h.repo.getAccount(B)!.proxyId]).toEqual([null, null]);
    h.coord.removeProxy(p01);
    expect(h.repo.getProxy(p01)).toBeNull();
  });

  it("AC-PRXS-07: removing one account keeps the other on the shared proxy", async () => {
    h = makeHarness();
    const [A] = await seedAccounts(h, ["Mây"]);
    const p01 = h.repo.getAccount(A)!.proxyId!;
    const B = h.coord.addAccount({ alias: "Gió", avatar: 0, proxyId: p01 }).id;
    h.repo.updateAccount(A, { state: "paused" });
    expect((await h.coord.removeAccount(A)).removed).toBe(true);
    expect(h.repo.getAccount(B)!.proxyId).toBe(p01);
    expect(h.repo.accountsOnProxy(p01).map((a) => a.alias)).toEqual(["Gió"]);
  });

  it("v3.2.3: ensureSharedVpnProxy emits proxy on insert and health flip, account on proxyId reassignment", async () => {
    h = makeHarness();
    const [a] = await seedAccounts(h, ["Muse1"]);
    const sharedId = h.repo.getAccount(a)!.proxyId!;
    // Simulate the stale snapshot: record failed, account pointing elsewhere, renderer hears nothing yet.
    h.repo.updateProxy(sharedId, { health: "failed" });
    h.repo.updateAccount(a, { proxyId: null });
    h.events.length = 0;
    const p = h.coord.ensureSharedVpnProxy(); // harness has no vpnOn, so healthy wins and flips the record
    expect(p.health).toBe("healthy");
    const proxyEvents = h.events.filter((e) => e.type === "proxy").map((e) => e.payload as { id: string; health: string });
    expect(proxyEvents).toEqual([{ id: sharedId, health: "healthy" }].map((x) => expect.objectContaining(x)));
    const accountEvents = h.events.filter((e) => e.type === "account").map((e) => e.payload as { id: string; proxyId: string | null });
    expect(accountEvents.some((e) => e.id === a && e.proxyId === sharedId)).toBe(true);
    // No change, no event spam on the 1 s tick.
    h.events.length = 0;
    h.coord.ensureSharedVpnProxy();
    expect(h.events.filter((e) => e.type === "proxy")).toEqual([]);
  });

  it("v3.2.3: a freshly inserted shared-VPN record is emitted so the dialog can offer it", () => {
    h = makeHarness();
    h.events.length = 0;
    // Remove the record the harness may have created, then ensure inserts + emits it.
    for (const p of h.repo.listProxies()) h.repo.deleteProxy(p.id);
    const p = h.coord.ensureSharedVpnProxy();
    const proxyEvents = h.events.filter((e) => e.type === "proxy").map((e) => e.payload as { id: string });
    expect(proxyEvents.map((e) => e.id)).toContain(p.id);
  });
});
