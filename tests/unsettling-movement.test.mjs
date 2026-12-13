import { describe, it, expect, vi } from "vitest";
import { windowActive, unsettlingTargets, resolveUnsettlingMovement, withUnsettlingMovement, unsettlingItemOf, unsettlingEntryFor, setUnsettlingTable } from "../scripts/unsettling-movement.mjs";
import { encodeSourceKey } from "../scripts/npc-ability-immunity-record.mjs";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { validateUnsettlingTable } from "../scripts/unsettling-movement.mjs";

// #2016: when a vermlek Inhabits or Abandons a Body, creatures within 30 ft that can see it make a Will save: Frightened 1 on a failure, plus
// Sickened 1 on a critical failure; every creature rolled is then immune to this vermlek's Unsettling Movement for 24 hours.
const slice = JSON.parse(readFileSync(new URL("./fixtures/npc-unsettling-movement-slice.json", import.meta.url), "utf8"));
const MODULE = "pf2e-dungeon-crawl";
const ENTRY = { key: "k", name: "Unsettling Movement", descriptionHash: "1a8dba8d14ebc7", dc: 19, radiusFeet: 30, windowSeconds: 86400, reviewer: "Vermlek (Monster Core 2): Will DC 19." };
const SRC = "Scene.s1.Token.verm";
const NOW = 1_000_000;
// Live shape: actor flags are plain objects; the window is the #1817 npcAbilityImmunity record { "<encoded source key>": { slug: expiry } }.
const actor = (flag = null, extra = {}) => ({ flags: { [MODULE]: flag ? { npcAbilityImmunity: flag } : {} }, getFlag: (m, k) => (flag && m === MODULE && k === "npcAbilityImmunity" ? flag : undefined), ...extra });
const mk = (id, ft, o = {}) => ({ id, name: id, token: { id, uuid: `Scene.s1.Token.${id}`, _ft: ft }, actor: actor(o.flag, { blinded: o.blinded }), isDefeated: false, _ft: ft, _vis: o.vis ?? "clear" });
const verm = { id: "verm", name: "Vermlek", token: { id: "verm", uuid: SRC }, actor: actor(), isDefeated: false };

const baseDeps = (over = {}) => ({
  now: () => NOW,
  sourceKey: SRC,
  distanceFeet: (_v, tok) => tok._ft,
  visibility: (_c, _v) => "clear",
  blinded: (a) => a.blinded === true,
  ...over,
});

describe("windowActive", () => {
  it("live while the recorded expiry is in the future for this source and slug; expired or other source is not", () => {
    const rec = { [encodeSourceKey(SRC)]: { "unsettling-movement": NOW + 5 } };
    expect(windowActive({ flags: {}, getFlag: () => rec }, SRC, NOW)).toBe(true);
    expect(windowActive({ flags: {}, getFlag: () => ({ [encodeSourceKey(SRC)]: { "unsettling-movement": NOW - 1 } }) }, SRC, NOW)).toBe(false);
    expect(windowActive({ flags: {}, getFlag: () => rec }, "Scene.s1.Token.other", NOW)).toBe(false);
    expect(windowActive({ flags: {}, getFlag: () => undefined }, SRC, NOW)).toBe(false);
  });
});

describe("unsettlingTargets", () => {
  const combat = (list) => ({ combatants: [verm, ...list] });
  it("within 30 ft and seen: yes (an ally of the vermlek too, #2016 owner decision: the text says all creatures); beyond, hidden, blinded, the vermlek and a live window: no; an expired window: yes", () => {
    const near = mk("near", 10), edge = mk("edge", 30), far = mk("far", 35);
    const hidden = mk("hidden", 10), blind = mk("blind", 10, { blinded: true }), ally = mk("ally", 10), windowed = mk("win", 10, { flag: { [encodeSourceKey(SRC)]: { "unsettling-movement": NOW + 100 } } });
    const expired = mk("exp", 10, { flag: { [encodeSourceKey(SRC)]: { "unsettling-movement": NOW - 100 } } });
    const list = [near, edge, far, hidden, blind, ally, windowed, expired];
    const deps = baseDeps({ visibility: (c) => (c.id === "hidden" ? "hidden" : "clear") });
    // the visibility dep receives the creature's token and the vermlek's token
    const got = unsettlingTargets(combat(list), verm, ENTRY, { ...deps, visibility: (obsTok) => (obsTok.id === "hidden" ? "hidden" : "clear") });
    expect(got.map((c) => c.id)).toEqual(["near", "edge", "ally", "exp"]);
  });
  it("concealed counts as seeing it", () => {
    const c = mk("c", 10);
    expect(unsettlingTargets({ combatants: [verm, c] }, verm, ENTRY, baseDeps({ visibility: () => "concealed" }))).toHaveLength(1);
  });
  it("a defeated creature is not rolled", () => {
    const c = { ...mk("d", 10), isDefeated: true };
    expect(unsettlingTargets({ combatants: [verm, c] }, verm, ENTRY, baseDeps())).toEqual([]);
  });
});

describe("resolveUnsettlingMovement", () => {
  const run = async (targets, outcomes, over = {}) => {
    const rollSave = vi.fn(async (t) => outcomes[t.id]);
    const applyDegree = vi.fn(async () => "applied");
    const writeWindow = vi.fn(async () => {});
    const result = await resolveUnsettlingMovement({ combatants: [verm, ...targets] }, verm, { name: "Unsettling Movement" }, ENTRY, baseDeps({ rollSave, applyDegree, writeWindow, ...over }));
    return { result, rollSave, applyDegree, writeWindow };
  };
  it("failure: Frightened 1; critical failure: Frightened 1 and Sickened 1; successes apply nothing; everyone rolled gets a 24 h window", async () => {
    const [a, b, c, d] = [mk("a", 5), mk("b", 10), mk("c", 15), mk("d", 20)];
    const r = await run([a, b, c, d], { a: "failure", b: "criticalFailure", c: "success", d: "criticalSuccess" });
    expect(r.applyDegree).toHaveBeenCalledTimes(2);
    expect(r.applyDegree.mock.calls[0][1].conditions).toEqual([{ slug: "frightened", value: 1, durationSeconds: null }]);
    expect(r.applyDegree.mock.calls[1][1].conditions).toEqual([{ slug: "frightened", value: 1, durationSeconds: null }, { slug: "sickened", value: 1, durationSeconds: null }]);
    expect(r.writeWindow.mock.calls.map(([t, s]) => [t.id, s])).toEqual([["a", 86400], ["b", 86400], ["c", 86400], ["d", 86400]]);
    expect(r.result.rolled.map((x) => x.outcome)).toEqual(["failure", "criticalFailure", "success", "criticalSuccess"]);
    expect(r.result.text).toContain("4 creatures");
  });
  it("a creature inside its window is not rolled and gets no new window; a different vermlek still affects it", async () => {
    const windowed = mk("w", 10, { flag: { [encodeSourceKey(SRC)]: { "unsettling-movement": NOW + 100 } } });
    const first = await run([windowed], { w: "failure" });
    expect(first.rollSave).not.toHaveBeenCalled();
    expect(first.writeWindow).not.toHaveBeenCalled();
    const other = await run([windowed], { w: "failure" }, { sourceKey: "Scene.s1.Token.other" });
    expect(other.rollSave).toHaveBeenCalledTimes(1);
  });
  it("one throwing save is logged, the next creature still rolls, and the failed one still gets a window", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const [a, b] = [mk("a", 5), mk("b", 10)];
    const rollSave = vi.fn(async (t) => { if (t.id === "a") throw new Error("boom"); return "failure"; });
    const applyDegree = vi.fn(async () => "ok");
    const writeWindow = vi.fn(async () => {});
    const r = await resolveUnsettlingMovement({ combatants: [verm, a, b] }, verm, {}, ENTRY, baseDeps({ rollSave, applyDegree, writeWindow }));
    expect(applyDegree).toHaveBeenCalledTimes(1);
    expect(writeWindow.mock.calls.map(([t]) => t.id)).toEqual(["b"]);
    expect(r.text).toMatch(/by hand/);
  });
  it("no save result: nothing applied, resolved by hand, no window", async () => {
    const r = await run([mk("a", 5)], { a: null });
    expect(r.applyDegree).not.toHaveBeenCalled();
    expect(r.writeWindow).not.toHaveBeenCalled();
    expect(r.result.text).toMatch(/by hand/);
  });
});

describe("withUnsettlingMovement (the trigger)", () => {
  const real = (name) => slice.creatures.find((c) => c.actor === name).item;
  const withItem = (item) => ({ ...verm, actor: { ...verm.actor, itemTypes: { action: [{ type: "action", name: item.name, system: item.system }] } } });
  const table = () => [ENTRY];
  const mkDeps = () => {
    const target = mk("t", 10);
    return { target, deps: baseDeps({ rollSave: vi.fn(async () => "failure"), applyDegree: vi.fn(async () => "x"), writeWindow: vi.fn(async () => {}), loadTable: async () => table() }) };
  };
  it("a performed Inhabit or Abandon rolls the creatures in range and appends to the result text", async () => {
    const { target, deps } = mkDeps();
    const combatant = withItem(real("Vermlek"));
    const out = await withUnsettlingMovement({ combatants: [combatant, target] }, combatant, { performed: true, text: "inhabits a body" }, deps);
    expect(deps.rollSave).toHaveBeenCalledTimes(1);
    expect(out.text).toMatch(/^inhabits a body; Unsettling Movement: 1 creature/);
    expect(out.performed).toBe(true);
  });
  it("a refused ability, a vermlek without the item or with a changed text, rolls nobody and returns the result unchanged", async () => {
    const { target, deps } = mkDeps();
    const combatant = withItem(real("Vermlek"));
    const refused = { performed: false };
    expect(await withUnsettlingMovement({ combatants: [combatant, target] }, combatant, refused, deps)).toBe(refused);
    const bare = { ...verm, actor: { ...verm.actor, itemTypes: { action: [] } } };
    const ok = { performed: true, text: "t" };
    expect(await withUnsettlingMovement({ combatants: [bare, target] }, bare, ok, deps)).toBe(ok);
    const changed = withItem({ ...real("Vermlek"), system: { ...real("Vermlek").system, description: { value: real("Vermlek").system.description.value + " x" } } });
    expect(await withUnsettlingMovement({ combatants: [changed, target] }, changed, ok, deps)).toBe(ok);
    expect(deps.rollSave).not.toHaveBeenCalled();
  });
  it("a throwing table load or hook leaves the Inhabit's own result intact", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { target, deps } = mkDeps();
    const combatant = withItem(real("Vermlek"));
    const ok = { performed: true, text: "t" };
    expect(await withUnsettlingMovement({ combatants: [combatant, target] }, combatant, ok, { ...deps, loadTable: async () => { throw new Error("x"); } })).toBe(ok);
  });
  it("unsettlingItemOf finds the matching action item by table", () => {
    expect(unsettlingItemOf(withItem(real("Vermlek")).actor, table())?.name).toBe("Unsettling Movement");
    expect(unsettlingItemOf({ itemTypes: { action: [] } }, table())).toBeNull();
  });
});

// #2016 owner decision: the text says "all creatures within 30 feet who can see the vermlek", with no exception for the vermlek's allies.
describe("an ally of the vermlek rolls exactly like an enemy (real vermlek)", () => {
  const data = checkPf2eDataDir();
  const table = validateUnsettlingTable(JSON.parse(readFileSync(new URL("../data/npc-unsettling-movement.json", import.meta.url), "utf8"))).entries;
  // Live shape: a Foundry Collection iterates its values; pf2e's actor.conditions is one. Plain shape: a bare array.
  class Conditions extends Map { *[Symbol.iterator]() { yield* this.values(); } }
  const liveConds = (...slugs) => new Conditions(slugs.map((s) => [s, { slug: s }]));
  const liveCreature = (id, ft, o = {}) => ({
    id, name: id, isDefeated: o.defeated === true,
    token: { id, uuid: `Scene.s1.Token.${id}`, disposition: o.disposition ?? -1, _ft: ft },
    actor: { ...actor(o.flag), conditions: liveConds(...(o.blinded ? ["blinded"] : [])) },
  });
  const liveBlinded = (a) => Array.from(a.conditions).some((c) => c.slug === "blinded");
  const realVermlek = () => {
    requirePf2eDataDir();
    const real = JSON.parse(readFileSync(`${data.packsDir}/pathfinder-monster-core-2/vermlek.json`, "utf8"));
    const item = real.items.find((i) => i.name === "Unsettling Movement");
    const verm = { id: "verm", name: "Vermlek", isDefeated: false, token: { id: "verm", uuid: SRC, disposition: -1 }, actor: { ...actor(), itemTypes: { action: [{ type: "action", name: item.name, system: item.system }] } } };
    const entry = unsettlingEntryFor(verm.actor.itemTypes.action[0], table);
    return { verm, entry };
  };
  const deps = (rolls, writes, outcome = "failure") => ({
    now: () => NOW, sourceKey: SRC, distanceFeet: (_v, tok) => tok._ft, visibility: () => "clear", blinded: liveBlinded,
    rollSave: vi.fn(async (t) => { rolls.push(t.id); return typeof outcome === "function" ? outcome(t) : outcome; }),
    applyDegree: vi.fn(async () => "applied"), writeWindow: vi.fn(async (t, s) => { writes.push([t.id, s]); }),
  });

  it.skipIf(data.missing)("the real vermlek's item resolves to the 30 ft / DC 19 / 24 h entry", () => {
    const { entry } = realVermlek();
    expect(entry).toMatchObject({ dc: 19, radiusFeet: 30, windowSeconds: 86400 });
  });
  it.skipIf(data.missing)("an ally within 30 ft that sees the vermlek gets the Will save, the degree and the 24 h window; so does an enemy", async () => {
    const { verm, entry } = realVermlek();
    const ally = liveCreature("ally", 20, { disposition: -1 }), enemy = liveCreature("enemy", 20, { disposition: 1 });
    const rolls = [], writes = [];
    const d = deps(rolls, writes, (t) => (t.id === "ally" ? "criticalFailure" : "failure"));
    const out = await withUnsettlingMovement({ combatants: [verm, ally, enemy] }, verm, { performed: true, text: "inhabits" }, { ...d, loadTable: async () => table });
    expect(rolls).toEqual(["ally", "enemy"]);
    expect(d.applyDegree.mock.calls.map(([t, deg]) => [t.id, deg.conditions.map((c) => c.slug)])).toEqual([["ally", ["frightened", "sickened"]], ["enemy", ["frightened"]]]);
    expect(writes).toEqual([["ally", entry.windowSeconds], ["enemy", entry.windowSeconds]]);
    expect(out.text).toMatch(/2 creatures/);
  });
  it.skipIf(data.missing)("an ally beyond 30 ft, blinded, or inside a live window, the vermlek itself and a defeated creature are not rolled", async () => {
    const { verm, entry } = realVermlek();
    const far = liveCreature("far", 35), blind = liveCreature("blind", 10, { blinded: true }), defeated = liveCreature("dead", 10, { defeated: true });
    const win = liveCreature("win", 10, { flag: { [encodeSourceKey(SRC)]: { "unsettling-movement": NOW + 100 } } });
    const rolls = [], writes = [];
    await resolveUnsettlingMovement({ combatants: [verm, far, blind, defeated, win] }, verm, {}, entry, deps(rolls, writes));
    expect(rolls).toEqual([]);
    expect(writes).toEqual([]);
  });
  it("plain shape (conditions as an array, no live collection): an ally within range is rolled", () => {
    const ally = mk("ally", 10);
    ally.token.disposition = -1;
    verm.token.disposition = -1;
    expect(unsettlingTargets({ combatants: [verm, ally] }, verm, ENTRY, baseDeps()).map((c) => c.id)).toEqual(["ally"]);
  });
});
