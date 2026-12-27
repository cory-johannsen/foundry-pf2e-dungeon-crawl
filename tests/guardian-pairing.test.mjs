import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pairGuardians } from "../scripts/guardian-pairing.mjs";
import { validateBondTable, setBondTable, writeBond } from "../scripts/bond-lifecycle.mjs";
import { readBond, bondedWithHost, bondedOrAdjacentToWard, guardiansBondedTo } from "../scripts/bond.mjs";
import { havePack, packGuardian } from "./helpers/guardian-pack.mjs";
import { readFileSync } from "node:fs";

// #2012: a generated guardian starts bonded to the nearest ally of its own group. Fixtures are the LIVE shape: the guardian is
// the real pf2e 8.7.2 compendium actor (loaded through the pf2e data check), placed as an UNLINKED token (actorLink false, a
// synthetic actor reading flags through getFlag/setFlag/unsetFlag, isToken true), positions in pixels, `hidden` a boolean, a
// scene.tokens Collection (get / contents / iterator), and the spawn return shape `{ name, actorId, tokenId }`.
const MODULE = "pf2e-dungeon-crawl";
const G = 100;
const TABLE = validateBondTable(JSON.parse(readFileSync(new URL("../data/npc-bond-abilities.json", import.meta.url), "utf8"))).entries;

beforeEach(() => {
  setBondTable(TABLE);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
});
afterEach(() => { setBondTable(null); vi.restoreAllMocks(); });

function fixtureActor({ name, level = 1, items = [], type = "npc", flags = {} }) {
  const a = { name, type, isToken: true, items, system: { details: { level: { value: level } } }, flags: { ...flags } };
  a.getFlag = (m, k) => (m === MODULE ? a.flags[k] : undefined);
  a.setFlag = vi.fn(async (m, k, v) => { if (m === MODULE) a.flags[k] = structuredClone(v); });
  a.unsetFlag = vi.fn(async (m, k) => { if (m === MODULE) delete a.flags[k]; });
  return a;
}

/** The pack's real guardian items (name, type, system), as a placed actor's items. */
function guardianItems(name) {
  return packGuardian(name).json.items.map((i) => structuredClone({ _id: i._id, id: i._id, name: i.name, type: i.type, system: i.system }));
}

/** A scene with placed tokens: `specs` = { id, name, gx, gy, level?, guardian?, type?, flags?, size? }. */
function sceneOf(specs) {
  const scene = { id: "scene1", grid: { size: G } };
  const tokens = specs.map((s) => {
    const actor = fixtureActor({ name: s.name, level: s.level ?? 1, type: s.type ?? "npc", items: s.guardian ? guardianItems(s.guardian) : [], flags: s.flags ?? {} });
    const t = { id: s.id, name: s.name, x: s.gx * G, y: s.gy * G, width: s.size ?? 1, height: s.size ?? 1, hidden: false, actorLink: false, actor, parent: scene };
    t.update = vi.fn(async (d) => { Object.assign(t, d); });
    t.move = vi.fn(async ({ x, y }) => { t.x = x; t.y = y; });
    return t;
  });
  const byId = new Map(tokens.map((t) => [t.id, t]));
  scene.tokens = { get: (id) => byId.get(id) ?? null, contents: tokens, [Symbol.iterator]: () => byId.values() };
  return { scene, tokens, by: (id) => byId.get(id), placed: tokens.map((t) => ({ name: t.name, actorId: `a-${t.id}`, tokenId: t.id })) };
}

describe.skipIf(!havePack)("pairGuardians (#2012)", () => {
  it("pairs a Tattoo Guardian with the nearest ally of its group, never the player character, and posts the chat line", async () => {
    const w = sceneOf([
      { id: "g", name: "Tattoo Guardian", gx: 2, gy: 2, level: 3, guardian: "Tattoo Guardian" },
      { id: "far", name: "Goblin Warrior", gx: 8, gy: 2 },
      { id: "near", name: "Goblin Warrior", gx: 4, gy: 2 },
      { id: "pc", name: "Valeros", gx: 3, gy: 2, type: "character" },
    ]);
    const out = await pairGuardians(w.scene, w.placed.filter((p) => p.tokenId !== "pc"));
    expect(out.paired).toEqual([{ guardianId: "g", hostId: "near" }]);
    expect(readBond(w.by("g").actor, w.scene)).toEqual({ hostTokenId: "near", state: "bonded" });
    expect(out.notes).toEqual(["Tattoo Guardian starts bonded to Goblin Warrior."]);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining("Tattoo Guardian starts bonded to Goblin Warrior."), whisper: ["gm1"] }));
  });
  it("never picks a player character even when it is the only candidate, and leaves a lone guardian unbonded", async () => {
    const w = sceneOf([
      { id: "g", name: "Thorn Guardian", gx: 2, gy: 2, level: 16, guardian: "Thorn Guardian" },
      { id: "pc", name: "Valeros", gx: 3, gy: 2, type: "character" },
    ]);
    const out = await pairGuardians(w.scene, w.placed);
    expect(out.paired).toEqual([]);
    expect(w.by("g").actor.setFlag).not.toHaveBeenCalled();
    expect(w.by("g").hidden).toBe(false);
    expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
  });
  it("a tie in distance goes to the higher level, then the name, then the id", async () => {
    const mk = (a, b) => sceneOf([
      { id: "g", name: "Tattoo Guardian", gx: 5, gy: 5, level: 3, guardian: "Tattoo Guardian" },
      { id: "a", name: a.name, gx: 3, gy: 5, level: a.level },
      { id: "b", name: b.name, gx: 7, gy: 5, level: b.level },
    ]);
    let w = mk({ name: "Abe", level: 1 }, { name: "Zed", level: 4 });
    await pairGuardians(w.scene, w.placed);
    expect(readBond(w.by("g").actor, w.scene).hostTokenId).toBe("b");
    w = mk({ name: "Zed", level: 2 }, { name: "Abe", level: 2 });
    await pairGuardians(w.scene, w.placed);
    expect(readBond(w.by("g").actor, w.scene).hostTokenId).toBe("b");
    w = mk({ name: "Same", level: 2 }, { name: "Same", level: 2 });
    await pairGuardians(w.scene, [...w.placed].reverse());
    expect(readBond(w.by("g").actor, w.scene).hostTokenId).toBe("a");
  });
  it("a guardian that already has a record is untouched", async () => {
    const w = sceneOf([
      { id: "g", name: "Tattoo Guardian", gx: 2, gy: 2, level: 3, guardian: "Tattoo Guardian", flags: { bond: { hostTokenId: "far", state: "free" } } },
      { id: "far", name: "Goblin Warrior", gx: 8, gy: 2 },
      { id: "near", name: "Goblin Warrior", gx: 3, gy: 2 },
    ]);
    const out = await pairGuardians(w.scene, w.placed);
    expect(out.paired).toEqual([]);
    expect(w.by("g").actor.setFlag).not.toHaveBeenCalled();
    expect(w.by("g").actor.flags.bond).toEqual({ hostTokenId: "far", state: "free" });
    expect(w.by("g").move).not.toHaveBeenCalled();
  });
  it("another guardian is never the host (a bonded one is hidden on its own host)", async () => {
    const w = sceneOf([
      { id: "g1", name: "Tattoo Guardian", gx: 2, gy: 2, level: 3, guardian: "Tattoo Guardian" },
      { id: "g2", name: "Thorn Guardian", gx: 3, gy: 2, level: 16, guardian: "Thorn Guardian" },
      { id: "far", name: "Goblin Warrior", gx: 9, gy: 2 },
    ]);
    const out = await pairGuardians(w.scene, w.placed);
    expect(out.paired).toEqual([{ guardianId: "g2", hostId: "far" }, { guardianId: "g1", hostId: "far" }]);
    expect(guardiansBondedTo(w.scene, "far").map((t) => t.id).sort()).toEqual(["g1", "g2"]);
  });
  it("writes what a combat Bond writes: the record, the hidden token on the host's square, and Share Life reads it; Interpose is offered", async () => {
    for (const [guardian, level, interpose] of [["Chakanaj", 14, bondedWithHost], ["Tattoo Guardian", 3, bondedOrAdjacentToWard], ["Thorn Guardian", 16, bondedOrAdjacentToWard]]) {
      const w = sceneOf([
        { id: "g", name: guardian, gx: 1, gy: 1, level, guardian },
        { id: "host", name: "Goblin Warrior", gx: 2, gy: 1 },
      ]);
      const out = await pairGuardians(w.scene, w.placed);
      expect(out.paired).toEqual([{ guardianId: "g", hostId: "host" }]);
      const g = w.by("g");
      expect(g.actor.setFlag).toHaveBeenCalledWith(MODULE, "bond", { hostTokenId: "host", state: "bonded" });
      expect(g.hidden).toBe(true);
      expect([g.x, g.y]).toEqual([2 * G, 1 * G]);
      expect(g.move).toHaveBeenCalledWith({ x: 2 * G, y: 1 * G, action: "displace" }, { pf2edcScripted: true });
      expect(guardiansBondedTo(w.scene, "host")).toEqual([g]);
      expect(interpose(g.actor, w.scene, { selfToken: g, isAdjacent: () => false })).toBe(true);
    }
  });
  it("equals writeBond's own result (one path builds the record)", async () => {
    const a = sceneOf([{ id: "g", name: "Tattoo Guardian", gx: 1, gy: 1, level: 3, guardian: "Tattoo Guardian" }, { id: "host", name: "Goblin Warrior", gx: 4, gy: 3 }]);
    const b = sceneOf([{ id: "g", name: "Tattoo Guardian", gx: 1, gy: 1, level: 3, guardian: "Tattoo Guardian" }, { id: "host", name: "Goblin Warrior", gx: 4, gy: 3 }]);
    await pairGuardians(a.scene, a.placed);
    expect(await writeBond(b.by("g").actor, b.by("g"), b.by("host"))).toBe(true);
    expect(a.by("g").actor.flags).toEqual(b.by("g").actor.flags);
    expect([a.by("g").x, a.by("g").y, a.by("g").hidden]).toEqual([b.by("g").x, b.by("g").y, b.by("g").hidden]);
  });
  it("a failing write rolls back and one guardian's failure does not stop the next", async () => {
    const w = sceneOf([
      { id: "g1", name: "Tattoo Guardian", gx: 1, gy: 1, level: 3, guardian: "Tattoo Guardian" },
      { id: "g2", name: "Thorn Guardian", gx: 1, gy: 4, level: 16, guardian: "Thorn Guardian" },
      { id: "host", name: "Goblin Warrior", gx: 3, gy: 3 },
    ]);
    w.by("g2").move = vi.fn(async () => { throw new Error("blocked"); });
    const out = await pairGuardians(w.scene, w.placed);
    expect(out.paired).toEqual([{ guardianId: "g1", hostId: "host" }]);
    expect(w.by("g2").actor.flags.bond).toBeUndefined();
    expect(w.by("g2").hidden).toBe(false);
    expect([w.by("g2").x, w.by("g2").y]).toEqual([1 * G, 4 * G]);
    expect(readBond(w.by("g1").actor, w.scene)).toEqual({ hostTokenId: "host", state: "bonded" });
  });
  it("one pairing that throws outright (a broken token) does not stop the next guardian or reject", async () => {
    const w = sceneOf([
      { id: "g1", name: "Tattoo Guardian", gx: 1, gy: 1, level: 3, guardian: "Tattoo Guardian" },
      { id: "g2", name: "Thorn Guardian", gx: 1, gy: 4, level: 16, guardian: "Thorn Guardian" },
      { id: "host", name: "Goblin Warrior", gx: 3, gy: 3 },
    ]);
    const write = vi.fn(async (actor) => { if (actor === w.by("g2").actor) throw new Error("boom"); return true; });
    const out = await pairGuardians(w.scene, w.placed, { write });
    expect(write).toHaveBeenCalledTimes(2);
    expect(out.paired).toEqual([{ guardianId: "g1", hostId: "host" }]);
  });
  it("is deterministic and independent of the input order", async () => {
    const specs = () => [
      { id: "g1", name: "Tattoo Guardian", gx: 5, gy: 5, level: 3, guardian: "Tattoo Guardian" },
      { id: "g2", name: "Thorn Guardian", gx: 6, gy: 6, level: 16, guardian: "Thorn Guardian" },
      { id: "a", name: "Goblin", gx: 3, gy: 5, level: 1 },
      { id: "b", name: "Archer", gx: 7, gy: 5, level: 1 },
      { id: "c", name: "Hound", gx: 7, gy: 7, level: 2 },
    ];
    const run = async (order) => {
      const w = sceneOf(specs());
      const out = await pairGuardians(w.scene, order(w.placed));
      return { paired: [...out.paired].sort((x, y) => x.guardianId.localeCompare(y.guardianId)), flags: w.tokens.map((t) => t.actor.flags) };
    };
    const a = await run((p) => p);
    const b = await run((p) => [...p].reverse());
    expect(b).toEqual(a);
    expect(await run((p) => p)).toEqual(a);
  });
  it("matches the guardian by its Bond item (a drifted text is not a guardian), a plain creature with the same name is left alone, and an empty or one-token group is a no-op", async () => {
    const w = sceneOf([
      { id: "g", name: "Tattoo Guardian", gx: 2, gy: 2, level: 3 },
      { id: "o", name: "Goblin Warrior", gx: 3, gy: 2 },
    ]);
    expect((await pairGuardians(w.scene, w.placed)).paired).toEqual([]);
    expect((await pairGuardians(w.scene, [])).paired).toEqual([]);
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    setBondTable(null);
    expect((await pairGuardians(w.scene, [w.placed[0]])).paired).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled(); // a group of one never loads the table
    vi.unstubAllGlobals();
    setBondTable(TABLE);
    expect((await pairGuardians(w.scene, undefined)).paired).toEqual([]);
  });
  it("accounts a placed token the scene no longer holds without failing", async () => {
    const w = sceneOf([{ id: "g", name: "Tattoo Guardian", gx: 2, gy: 2, level: 3, guardian: "Tattoo Guardian" }, { id: "o", name: "Goblin", gx: 3, gy: 2 }]);
    const out = await pairGuardians(w.scene, [...w.placed, { name: "Ghost", actorId: "x", tokenId: "gone" }]);
    expect(out.paired).toEqual([{ guardianId: "g", hostId: "o" }]);
  });
});
