// #2355: a Claim Wealth claim and a regurgitate both read-modify-write the `stolenItems` flag. A Foundry setFlag applies its
// local data only after the server roundtrip, so a write issued but not yet resolved is invisible to a re-read. The fake
// actor here models that: setFlag is async and DEFERS applying the data until the test resolves its gate. A claim and a
// regurgitate (and a vomit-all) must serialise behind one per-actor lock, so no item is lost or duplicated.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { claimItems, releaseSelected, releaseStolenItems, readStolenRecord } from "../scripts/stolen-items.mjs";

const MID = "pf2e-dungeon-crawl";
const rec = (id, name = id) => ({ item: { _id: id, name, type: "weapon", flags: {}, system: { containerId: null, usage: { value: "held-in-one-hand" } } }, contents: [], from: { actorId: "L0", tokenId: "t0", name: "Old" }, claimedAt: 1 });

let created;
let gates;
function makeActor(records) {
  const data = { stolenItems: records };
  const apply = (fn) => new Promise((resolve) => { gates.push(() => { fn(); resolve(); }); });
  const actor = {
    id: "demonActor", name: "Nalfeshnee", items: [],
    getFlag: (s, k) => (s === MID ? data[k] : undefined),
    setFlag: vi.fn((s, k, v) => apply(() => { data[k] = v; })),
    unsetFlag: vi.fn((s, k) => apply(() => { delete data[k]; })),
  };
  const scene = { id: "sc1", createEmbeddedDocuments: vi.fn(async (_t, docs) => docs.map((d, i) => ({ id: `n${i}`, ...d }))) };
  const token = { id: "demonTok", name: "Nalfeshnee", x: 1, y: 1, elevation: 0, parent: scene, actor };
  return { actor, token, data };
}
const loot = (id) => ({ id: `L-${id}`, name: "Corpse", deleteEmbeddedDocuments: vi.fn(async () => {}) });
const entry = (id) => ({ item: { id, name: id, toObject: () => ({ _id: id, name: id, type: "equipment", flags: {}, system: {} }) }, contents: [], lootActor: loot(id), tokenId: "t1" });
const tick = () => new Promise((r) => setTimeout(r, 0));
/** Lets the code run, then resolves pending setFlag roundtrips one at a time (FIFO) until none is left and `done` settled. */
async function settle(...promises) {
  let finished = false;
  Promise.all(promises).then(() => { finished = true; });
  for (let i = 0; i < 200 && !finished; i++) {
    await tick();
    const g = gates.shift();
    if (g) g();
  }
  await tick();
}
const ids = (actor) => readStolenRecord(actor).map((r) => r.item._id).sort();
const createNoop = async (_a, docs) => docs;

beforeEach(() => {
  created = { actors: [] };
  gates = [];
  globalThis.game = { ...(globalThis.game ?? {}), user: { isGM: true }, time: { worldTime: 2000 }, folders: [] };
  globalThis.Folder = { create: vi.fn(async () => null) };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.Actor = {
    createDocuments: vi.fn(async ([d]) => {
      const a = { id: "vomitActor", ...d, getTokenDocument: vi.fn(async (o) => ({ toObject: () => ({ actorId: "vomitActor", ...o }) })), delete: vi.fn(async () => {}) };
      created.actors.push(a);
      return [a];
    }),
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("claim and regurgitate share one per-actor record lock (setFlag applies only after its roundtrip)", () => {
  it("(a) a claim started while a regurgitate's record write is in flight: nothing lost, nothing duplicated", async () => {
    const { actor, token } = makeActor([rec("A"), rec("B")]);
    const reg = releaseSelected(actor, token, [{ itemId: "A", to: "hand" }], { createOnActor: createNoop });
    await tick();
    expect(gates).toHaveLength(1); // the regurgitate's rewrite, issued, not applied
    const e = entry("C");
    const claim = claimItems(actor, [e], { now: 5 });
    await settle(reg, claim);
    expect((await reg).hand).toEqual(["A"]);
    expect((await claim).claimed).toEqual(["C"]);
    expect(ids(actor)).toEqual(["B", "C"]);
    expect(e.lootActor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });

  it("(b) a regurgitate started while a claim's setFlag is in flight: the claimed item is not lost", async () => {
    const { actor, token } = makeActor([rec("A")]);
    const claim = claimItems(actor, [entry("C")], { now: 5 });
    await tick();
    expect(gates).toHaveLength(1); // the claim's write, issued, not applied
    const reg = releaseSelected(actor, token, [{ itemId: "A", to: "hand" }], { createOnActor: createNoop });
    await settle(reg, claim);
    expect((await claim).claimed).toEqual(["C"]);
    expect((await reg).hand).toEqual(["A"]);
    expect(ids(actor)).toEqual(["C"]);
  });

  it("a vomit-all started while a claim's write is in flight vomits the claimed item too, once", async () => {
    const { actor, token } = makeActor([rec("A")]);
    const claim = claimItems(actor, [entry("C")], { now: 5 });
    await tick();
    const dead = releaseStolenItems(actor, token, { reason: "death" });
    await settle(claim, dead);
    expect((await dead).dropped).toBe(2);
    expect(created.actors.flatMap((a) => a.items.map((i) => i._id)).sort()).toEqual(["A", "C"]);
    expect(ids(actor)).toEqual([]);
  });

  it("a vomit-all landing on a regurgitate whose write is in flight waits for it: released once, the rest vomited", async () => {
    const { actor, token } = makeActor([rec("A"), rec("B")]);
    const reg = releaseSelected(actor, token, [{ itemId: "A", to: "hand" }], { createOnActor: createNoop });
    await tick();
    const dead = releaseStolenItems(actor, token, { reason: "death" });
    await settle(reg, dead);
    expect((await dead).dropped).toBe(1);
    expect(created.actors.flatMap((a) => a.items.map((i) => i._id))).toEqual(["B"]);
    expect(ids(actor)).toEqual([]);
  });

  it("the claim-triggered vomit (called after claimItems returned) does not wait on the claim's own lock", async () => {
    const { actor, token } = makeActor([rec("A")]);
    const claim = claimItems(actor, [entry("C")], { now: 5 });
    await settle(claim);
    const out = await claim;
    const rel = releaseStolenItems(actor, token, { reason: "extradimensional", triggeredBy: "Bag" });
    await settle(rel);
    expect(out.claimed).toEqual(["C"]);
    expect((await rel).dropped).toBe(2);
  });

  it("a regurgitate arriving while a vomit-all waits on a claim's write is refused, and the claimed item is vomited", async () => {
    const { actor, token } = makeActor([rec("A")]);
    const claim = claimItems(actor, [entry("C")], { now: 5 });
    await tick();
    const dead = releaseStolenItems(actor, token, { reason: "death" });
    const late = await releaseSelected(actor, token, [{ itemId: "A", to: "hand" }], { createOnActor: createNoop });
    expect(late.error).toMatch(/already releasing/);
    await settle(claim, dead);
    expect((await dead).dropped).toBe(2);
  });

  it("the write re-reads the record: an entry added by a writer outside the lock during a creation survives", async () => {
    const { actor, token, data } = makeActor([rec("A"), rec("B")]);
    const reg = releaseSelected(actor, token, [{ itemId: "A", to: "hand" }], { createOnActor: async (_a, docs) => { data.stolenItems = [...data.stolenItems, rec("X")]; return docs; } });
    await settle(reg);
    expect((await reg).hand).toEqual(["A"]);
    expect(ids(actor)).toEqual(["B", "X"]);
  });

  it("a concurrent second regurgitate is still refused", async () => {
    const { actor, token } = makeActor([rec("A"), rec("B")]);
    const first = releaseSelected(actor, token, [{ itemId: "A", to: "hand" }], { createOnActor: createNoop });
    await tick();
    const second = await releaseSelected(actor, token, [{ itemId: "B", to: "hand" }], { createOnActor: createNoop });
    expect(second.error).toMatch(/already releasing/);
    await settle(first);
    expect(ids(actor)).toEqual(["B"]);
  });

  it("a failed claim still takes its record back, never throws, and does not wedge the lock for a later regurgitate", async () => {
    const { actor, token } = makeActor([rec("A")]);
    const e = entry("C");
    e.lootActor.deleteEmbeddedDocuments = vi.fn(async () => { throw new Error("nope"); });
    const claim = claimItems(actor, [e], { now: 5 });
    await settle(claim);
    expect((await claim).failed).toEqual(["C"]);
    expect(ids(actor)).toEqual(["A"]);
    const reg = releaseSelected(actor, token, [{ itemId: "A", to: "hand" }], { createOnActor: createNoop });
    await settle(reg);
    expect((await reg).hand).toEqual(["A"]);
    expect(ids(actor)).toEqual([]);
  });

  it("a failed claim write does not wedge the lock either", async () => {
    const { actor } = makeActor([rec("A")]);
    actor.setFlag = vi.fn(async () => { throw new Error("write failed"); });
    const out = await claimItems(actor, [entry("C")], { now: 5 });
    expect(out.failed).toEqual(["C"]);
    actor.setFlag = vi.fn((s, k, v) => new Promise((r) => gates.push(() => r())));
    const second = claimItems(actor, [entry("D")], { now: 5 });
    await settle(second);
    expect((await second).claimed).toEqual(["D"]);
  });
});
