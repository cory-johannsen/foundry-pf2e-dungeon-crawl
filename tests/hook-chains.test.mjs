import { describe, it, expect } from "vitest";
import { trackHookChain, settleHookChains } from "../scripts/hook-chains.mjs";

// #4370: a detached hook run is tracked until it settles, so a blast can wait for it (an event, not a timer).
const gate = () => { let open; const p = new Promise((r) => { open = r; }); return { p, open }; };
describe("hook-chains (#4370)", () => {
  it("settleHookChains waits for a tracked run's later write", async () => {
    const g = gate(); const writes = [];
    const hook = trackHookChain(async () => { await g.p; writes.push("token write"); });
    hook();
    let settled = false;
    const waiting = settleHookChains().then(() => { settled = true; });
    await Promise.resolve(); await Promise.resolve();
    expect(settled).toBe(false);
    g.open(); await waiting;
    expect(writes).toEqual(["token write"]);
  });
  it("starts the handler synchronously and passes this, args and the result through", async () => {
    const seen = [];
    const hook = trackHookChain(function (a, b) { seen.push([this?.tag, a, b]); return a + b; });
    const p = hook.call({ tag: "t" }, 1, 2);
    expect(seen).toEqual([["t", 1, 2]]);
    expect(await p).toBe(3);
  });
  it("a rejecting or throwing run still settles, and the caller still sees the rejection", async () => {
    const hook = trackHookChain(async () => { throw new Error("boom"); });
    const sync = trackHookChain(() => { throw new Error("sync"); });
    const a = hook(); const b = sync();
    await expect(a).rejects.toThrow("boom"); await expect(b).rejects.toThrow("sync");
    await settleHookChains();
  });
  it("a run that starts while waiting is waited for too; nothing in flight resolves at once", async () => {
    await settleHookChains();
    const g = gate(); const order = [];
    const second = trackHookChain(async () => { await g.p; order.push("second"); });
    const first = trackHookChain(async () => { await Promise.resolve(); second(); order.push("first"); }); // starts the second only after settleHookChains began waiting
    first();
    const waiting = settleHookChains().then(() => order.push("settled"));
    for (let i = 0; i < 20; i++) await Promise.resolve(); // far longer than the first run takes: only the late second run holds the wait
    expect(order).toEqual(["first"]);
    g.open(); await waiting;
    expect(order).toEqual(["first", "second", "settled"]);
  });
});
