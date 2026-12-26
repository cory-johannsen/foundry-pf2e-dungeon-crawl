import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { validateHazardReactionTable, resetHazardDriftWarnings, setHazardReactionTable } from "../scripts/hazard-reactions.mjs";
import { hazardTurn } from "../scripts/hazard-turn.mjs";
import { readForcedActions } from "../scripts/forced-actions.mjs";
import { liveHazard } from "./helpers/hazard-pack.mjs";
import * as env from "./helpers/hazard-runtime-env.mjs";

vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn(), getRunState: vi.fn() }));
const runtime = await import("../scripts/hazard-reaction-runtime.mjs");
const { installGlobals, creature, tokenDoc, makeScene, hazardToken, MODULE_ID } = env;

// #3683: the Dance of Death Prelude latches reset after 3600 world seconds of quiet. The hazard is the REAL pack item (hazards/dance-of-death.json);
// the clock is game.time.worldTime (a plain number of world seconds); the latch is the hazard actor's `hazardReactionLatch` flag object, written by
// setFlag, which in Foundry is an update() that MERGES objects (so the fixture merges: an omitted key would survive).
const { packsDir } = requirePf2eDataDir();
const PACK = JSON.parse(readFileSync(`${packsDir}/hazards/dance-of-death.json`, "utf8"));
const ROUTINE_TEXT = PACK.system.details.routine;
const TABLE = validateHazardReactionTable(JSON.parse(readFileSync(new URL("../data/hazard-reactions.json", import.meta.url), "utf8"))).entries;
const HOUR = 3600;

function dancer(id, { outcome = "failure", type = "character" } = {}) {
  const base = creature(id, id, { outcome, mods: { will: 5 }, conditions: [], type });
  const store = {};
  const effects = [];
  return Object.assign(base, {
    getFlag: (m, k) => (m === MODULE_ID ? store[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { store[k] = v; }),
    unsetFlag: vi.fn(async (m, k) => { delete store[k]; }),
    itemTypes: { condition: [], effect: effects },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { for (const d of docs) effects.push({ ...d, id: `eff${effects.length}`, delete: vi.fn(async () => {}) }); return docs; }),
    store,
  });
}
/** The live hazard actor with a flag store whose setFlag MERGES object values like Foundry's update(). */
function mergingHaunt() {
  const haunt = liveHazard("dance-of-death");
  const store = haunt.flags;
  haunt.setFlag = vi.fn(async (_m, k, v) => { store[k] = v && typeof v === "object" && !Array.isArray(v) ? { ...(store[k] ?? {}), ...v } : v; });
  return haunt;
}
let g;
beforeEach(() => {
  g = installGlobals();
  resetHazardDriftWarnings();
  setHazardReactionTable(TABLE);
  runtime.installHazardReactions();
});
const NEAR = [14, 5];
const move = (t) => ({ x: t.x });
function setup(movers) {
  const haunt = mergingHaunt();
  const hTok = hazardToken(haunt, 10, 5, { id: "htok-dance" });
  const toks = movers.map(({ actor, at }) => tokenDoc(actor, at[0], at[1]));
  const scene = makeScene([hTok, ...toks]);
  const join = vi.fn(async () => ({ joined: true }));
  return { haunt, hTok, toks, scene, join, deps: { joinHazard: join, lockReactions: vi.fn(async () => true), isGM: () => true } };
}
const at = (t) => { globalThis.game.time.worldTime = t; };
const approach = (s, i = 0) => runtime.handleHazardApproach(s.toks[i], move(s.toks[i]), s.deps);

describe("#3683 the Prelude latch resets after an hour of quiet", () => {
  it("the pack's Reset text is the hour this plan implements", () => {
    expect(PACK.system.details.reset).toContain("spends an hour retuning");
  });
  it("approach, Prelude, leave, re-enter 10 minutes later: no second Prelude; the Prelude stamped the hour", async () => {
    const pc = dancer("pc1", { outcome: "success" });
    const s = setup([{ actor: pc, at: NEAR }]);
    at(1000);
    await approach(s);
    expect(s.haunt.flags.hazardActiveAt).toBe(1000);
    at(1600);
    await approach(s);
    expect(pc.saves.will.roll).toHaveBeenCalledOnce();
    expect(s.haunt.flags.hazardActiveAt).toBe(1000); // a re-approach is not activity
  });
  it("the same creature after 3600 s of quiet is preluded again (initiative latch cleared, the haunt joins again); at 3599 s it is not", async () => {
    const pc = dancer("pc1", { outcome: "success" });
    const s = setup([{ actor: pc, at: NEAR }]);
    at(1000);
    await approach(s);
    expect(s.join).toHaveBeenCalledOnce();
    at(1000 + 3599);
    await approach(s);
    expect(pc.saves.will.roll).toHaveBeenCalledOnce();
    at(1000 + 3600);
    await approach(s);
    expect(pc.saves.will.roll).toHaveBeenCalledTimes(2);
    expect(s.join).toHaveBeenCalledTimes(2);
    expect(s.haunt.flags.hazardActiveAt).toBe(4600);
    at(4600 + 60);
    await approach(s);
    expect(pc.saves.will.roll).toHaveBeenCalledTimes(2); // the new run: no third
  });
  it("a creature already dancing is not preluded twice inside the run (NPC mover and PC mover)", async () => {
    const npc = dancer("n1", { outcome: "failure", type: "npc" });
    const pc = dancer("pc1", { outcome: "failure" });
    const s = setup([{ actor: npc, at: NEAR }, { actor: pc, at: [15, 5] }]);
    at(50);
    await approach(s, 0);
    await approach(s, 1);
    at(50 + 1800);
    await approach(s, 0);
    await approach(s, 1);
    expect(npc.saves.will.roll).toHaveBeenCalledOnce();
    expect(pc.saves.will.roll).toHaveBeenCalledOnce();
    expect(readForcedActions(npc).count).toBe(2);
  });
  it("a creature never preluded in this run still gets its Prelude", async () => {
    const a = dancer("a", { outcome: "success" });
    const b = dancer("b", { outcome: "success" });
    const s = setup([{ actor: a, at: NEAR }, { actor: b, at: [15, 5] }]);
    at(0);
    await approach(s, 0);
    at(1800);
    await approach(s, 1);
    expect(b.saves.will.roll).toHaveBeenCalledOnce();
    expect(s.haunt.flags.hazardActiveAt).toBe(1800);
  });
  it("other latch keys (another entry, another creature's key) survive the reset byte for byte", async () => {
    const pc = dancer("pc1", { outcome: "success" });
    const s = setup([{ actor: pc, at: NEAR }]);
    at(0);
    await approach(s);
    s.haunt.flags.hazardReactionLatch = { ...s.haunt.flags.hazardReactionLatch, "steam-jet|x": "t9", "other|approach|x": true };
    at(HOUR + 1);
    await approach(s);
    expect(s.haunt.flags.hazardReactionLatch["steam-jet|x"]).toBe("t9");
    expect(s.haunt.flags.hazardReactionLatch["other|approach|x"]).toBe(true);
  });
  it("an old world's latch with no stamp resets on the next approach, once, then stamps", async () => {
    const pc = dancer("pc1", { outcome: "success" });
    const s = setup([{ actor: pc, at: NEAR }]);
    s.haunt.flags.hazardReactionLatch = { [`dance-of-death-prelude|approach|${s.toks[0].id}`]: true, "dance-of-death-prelude|initiative": true };
    at(777);
    await approach(s);
    expect(pc.saves.will.roll).toHaveBeenCalledOnce();
    expect(s.haunt.flags.hazardActiveAt).toBe(777);
    at(800);
    await approach(s);
    expect(pc.saves.will.roll).toHaveBeenCalledOnce();
  });
  it("a throwing stamp write (or reset write) never stops the approach handler", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pc = dancer("pc1", { outcome: "success" });
    const s = setup([{ actor: pc, at: NEAR }]);
    const ok = s.haunt.setFlag;
    s.haunt.setFlag = vi.fn(async (m, k, v) => { if (k === "hazardActiveAt") throw new Error("denied"); return ok(m, k, v); });
    at(10);
    await approach(s);
    expect(pc.saves.will.roll).toHaveBeenCalledOnce();
    expect(s.join).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
  const deafen = (pc) => pc.itemTypes.condition.push({ slug: "deafened", value: 1, system: { slug: "deafened", value: { value: 1 } } });
  const immunise = (pc) => { pc.system = { ...pc.system, attributes: { immunities: [{ type: "auditory" }] } }; };
  const whispersOf = (key) => g.created.filter((m) => m.content.startsWith(`PF2EDC.Dungeon.Trap.Reaction.${key}|`));
  it.each([["Deafened", deafen, "CannotHearNote"], ["auditory-immune", immunise, "ImmuneNote"]])("a %s creature's approach fires no Prelude, stamps only if there is no stamp, and settling twice inside the hour whispers once", async (_n, make, note) => {
    const pc = dancer("pc1", { outcome: "success" });
    make(pc);
    const s = setup([{ actor: pc, at: NEAR }]);
    at(10);
    await approach(s);
    expect(pc.saves.will.roll).not.toHaveBeenCalled();
    expect(s.haunt.flags.hazardActiveAt).toBe(10); // stamp-if-missing: a latch always has a stamp
    at(20);
    await approach(s);
    expect(whispersOf(note)).toHaveLength(1);
    expect(s.haunt.flags.hazardActiveAt).toBe(10); // not moved: it is not activity
  });
  it.each([["Deafened", deafen], ["auditory-immune", immunise]])("a %s approach never moves an existing stamp", async (_n, make) => {
    const pc = dancer("pc1", { outcome: "success" });
    make(pc);
    const s = setup([{ actor: pc, at: NEAR }]);
    s.haunt.flags.hazardActiveAt = 5;
    at(100);
    await approach(s);
    expect(s.haunt.flags.hazardActiveAt).toBe(5);
  });
  it("an immune creature's latch is not read as an old world's: no second whisper at 3599 s, one more at 3600 s", async () => {
    const pc = dancer("pc1", { outcome: "success" });
    immunise(pc);
    const s = setup([{ actor: pc, at: NEAR }]);
    at(0);
    await approach(s);
    at(3599);
    await approach(s);
    expect(whispersOf("ImmuneNote")).toHaveLength(1);
    at(3600);
    await approach(s);
    expect(whispersOf("ImmuneNote")).toHaveLength(2);
  });
  it("an unreadable clock clears nothing and stamps nothing", async () => {
    const pc = dancer("pc1", { outcome: "success" });
    const s = setup([{ actor: pc, at: NEAR }]);
    at(0);
    await approach(s);
    const before = structuredClone(s.haunt.flags.hazardReactionLatch);
    globalThis.game.time.worldTime = undefined;
    await approach(s);
    expect(s.haunt.flags.hazardReactionLatch).toEqual(before);
    expect(pc.saves.will.roll).toHaveBeenCalledOnce();
  });
});

describe("#3683 a routine turn is activity", () => {
  const ROW = { name: PACK.name, descriptionHash: descriptionHash(ROUTINE_TEXT), reviewer: "x", fixture: { name: PACK.name, descriptionHash: descriptionHash(ROUTINE_TEXT) }, steps: [{ action: "trigger", targets: "allCreatures" }] };
  const turn = (haunt, extra = {}) => {
    const me = { id: "h", name: PACK.name, actor: haunt, token: { x: 0, y: 0, width: 1, height: 1 } };
    const deps = { table: [ROW], trigger: vi.fn(async () => {}), whisper: vi.fn(), post: vi.fn(), gmActive: () => true, endTurn: vi.fn(async () => {}), ...extra };
    return hazardTurn({ scene: { grid: { size: 1 } }, combatants: [me] }, me, deps);
  };
  it("a ran turn stamps the world time; a haunt that acted 30 minutes ago keeps its latches, one that acted 61 minutes ago resets", async () => {
    const pc = dancer("pc1", { outcome: "success" });
    const s = setup([{ actor: pc, at: NEAR }]);
    at(0);
    await approach(s); // Prelude, stamp 0
    at(1000);
    expect(await turn(s.haunt)).toEqual({ ran: true });
    expect(s.haunt.flags.hazardActiveAt).toBe(1000);
    at(1000 + 1800);
    await approach(s);
    expect(pc.saves.will.roll).toHaveBeenCalledOnce(); // 30 minutes after the turn: latches hold
    at(1000 + 3660);
    await approach(s);
    expect(pc.saves.will.roll).toHaveBeenCalledTimes(2); // 61 minutes after it: reset
  });
  it("a turn that did not run (a GM card) stamps nothing", async () => {
    const s = setup([]);
    at(500);
    expect((await turn(s.haunt, { table: [] })).ran).toBe(false);
    expect(s.haunt.flags.hazardActiveAt).toBeUndefined();
  });
  it("a hazard with no approach reaction is never stamped, and a throwing stamp does not stop the turn", async () => {
    const other = liveHazard("malevolent-mannequins");
    at(500);
    const me = { id: "h", name: other.name, actor: other, token: { x: 0, y: 0, width: 1, height: 1 } };
    const text = other.system.details.routine ?? "";
    const row = { ...ROW, name: other.name, descriptionHash: descriptionHash(text), fixture: { name: other.name, descriptionHash: descriptionHash(text) } };
    const deps = { table: [row], trigger: vi.fn(async () => {}), whisper: vi.fn(), post: vi.fn(), gmActive: () => true, endTurn: vi.fn(async () => {}) };
    expect(await hazardTurn({ scene: { grid: { size: 1 } }, combatants: [me] }, me, deps)).toEqual({ ran: true });
    expect(other.flags.hazardActiveAt).toBeUndefined();
    const haunt = mergingHaunt();
    haunt.setFlag = vi.fn(async () => { throw new Error("denied"); });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await turn(haunt)).toEqual({ ran: true });
    warn.mockRestore();
  });
});
