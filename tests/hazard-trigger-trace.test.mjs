import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { validateHazardReactionTable, resetHazardDriftWarnings } from "../scripts/hazard-reactions.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { fireActionFinished, traceRecordAgentAction } from "../scripts/hazard-action-trigger.mjs";
import { resetDiagnosisSession, resetTriggerTrace, traceTrigger, whyBarrageSkipped } from "../scripts/hazard-trigger-diagnosis.mjs";
import { FakeCollection } from "./helpers/hazard-pack.mjs";

// #3708: a one-line, deduped console.info (containing '#3708') at every early return of the action-finished trigger, so a live run that fires nothing
// says which gate stopped it. Fixtures are LIVE-shaped: the real pack items (a Collection), combatants as documents with getFlag, an UNLINKED synthetic
// token actor (flags behind getFlag), and the verifier's renamed gallery ('zz Renamed Gallery', _stats.compendiumSource kept).
const TABLE = validateHazardReactionTable(JSON.parse(readFileSync(new URL("../data/hazard-reactions.json", import.meta.url), "utf8"))).entries;
const { packsDir } = requirePf2eDataDir();
const pack = JSON.parse(readFileSync(`${packsDir}/hazards/poisoned-dart-gallery.json`, "utf8"));
const HF = "hazardCombatant";
const SRC = "Compendium.pf2e.hazards.Actor.lVqVDjXnHboMif7F";
const src = (f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8");

function gallery({ name = pack.name, hp = 56, flags = {}, compendiumSource = null } = {}) {
  const items = new FakeCollection();
  for (const i of structuredClone(pack.items)) items.set(i._id, { id: i._id, ...i });
  const dart = items.find((i) => i.name === "Poisoned Dart");
  const store = { ...flags };
  return { id: "act-gallery", name, type: "hazard", items, _stats: { compendiumSource }, system: { ...structuredClone(pack.system), attributes: { ...structuredClone(pack.system.attributes), hp: { value: hp, max: 56 } }, actions: [{ type: "strike", ready: true, item: dart, variants: [{ roll: vi.fn() }] }] }, getFlag: (_m, k) => store[k] };
}
const room = { x: 0, y: 0, width: 1000, height: 500, flags: { "pf2e-dungeon-crawl": { dungeonRoomBuilt: "r1" } } };
function creature(id, x, y, { type = "npc" } = {}) {
  const actor = { id: `a-${id}`, name: id, type, system: { attributes: { immunities: [] } } };
  return { id: `c-${id}`, tokenId: id, actorId: actor.id, name: id, actor, token: { id, x, y, width: 1, height: 1, name: id, actor, getFlag: () => undefined }, isDefeated: false, flags: {}, getFlag: () => undefined };
}
function world({ actor = gallery(), token = true, flagged = true, at = [200, 200] } = {}) {
  const goblin = creature("t-gob", ...at);
  const h = { id: "c-gallery", tokenId: "t-gallery", actorId: actor.id, name: actor.name, actor, token: token ? { id: "t-gallery", x: 800, y: 100, width: 1, height: 1, actor } : null, isDefeated: false, flags: flagged ? { "pf2e-dungeon-crawl": { [HF]: true } } : {}, getFlag: (_m, k) => (flagged && k === HF ? true : undefined) };
  return { goblin, h, combat: { id: "cmb", scene: { id: "scene", grid: { size: 100 }, tiles: [room], tokens: new FakeCollection() }, combatants: [h, goblin] } };
}
const deps = (over = {}) => ({ isGM: () => true, table: TABLE, announce: vi.fn(), whisper: vi.fn(), triggerTrap: vi.fn(async () => "failure"), sourceNameOf: (u) => (u === SRC ? pack.name : null), ...over });

let info;
const lines = () => info.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("#3708"));
const has = (gate) => lines().some((l) => l.includes(` ${gate}:`) || l.includes(`${gate}:`));
const count = (gate) => lines().filter((l) => l.includes(`${gate}:`)).length;

beforeEach(() => { resetDiagnosisSession(); resetHazardDriftWarnings(); resetTriggerTrace(); info = vi.spyOn(console, "info").mockImplementation(() => {}); });
afterEach(() => info.mockRestore());

describe("#3708 trace: fireActionFinished entry gates", () => {
  it("fire-enter names the combatant, the result and the candidate", async () => {
    const w = world();
    await fireActionFinished(w.combat, w.goblin, deps({ executionResult: "moved", candidate: { type: "stride", kind: "move", cost: 1 } }));
    expect(has("fire-enter")).toBe(true);
    const l = lines().find((x) => x.includes("fire-enter:"));
    expect(l).toContain("t-gob");
    expect(l).toContain("moved");
    expect(l).toContain("stride");
  });
  it("fire-not-gm when this client is not the active GM", async () => {
    const w = world();
    await fireActionFinished(w.combat, w.goblin, deps({ isGM: () => false, executionResult: "moved", candidate: { type: "stride", cost: 1 } }));
    expect(has("fire-not-gm")).toBe(true);
    expect(has("fire-sources")).toBe(false);
  });
  it("fire-not-performed for a Stride refusal, a skipped result and a cost-0 candidate, each naming the values", async () => {
    for (const [r, c] of [["no-route", { type: "stride", cost: 1 }], [{ skipped: "x" }, { type: "strike", cost: 1 }], ["moved", { type: "stride", cost: 0 }]]) {
      resetTriggerTrace(); info.mockClear();
      const w = world();
      const out = await fireActionFinished(w.combat, w.goblin, deps({ executionResult: r, candidate: c }));
      expect(out.fired).toEqual([]);
      const l = lines().find((x) => x.includes("fire-not-performed:"));
      expect(l, JSON.stringify(r)).toBeTruthy();
      expect(l).toContain(`cost=${c.cost}`);
    }
  });
});

describe("#3708 trace: barrageSources gates", () => {
  it("src-skip-combatant when the mover is a hazard combatant, or has no token", async () => {
    const w = world();
    await fireActionFinished(w.combat, w.h, deps());
    expect(has("src-skip-combatant")).toBe(true);
    resetTriggerTrace(); info.mockClear();
    const noTok = { ...w.goblin, token: null };
    await fireActionFinished(w.combat, noTok, deps());
    expect(has("src-skip-combatant")).toBe(true);
  });
  it("src-no-token-or-inactive for a joined gallery with no token, a disabled one and a destroyed one", async () => {
    for (const make of [() => world({ token: false }), () => world({ actor: gallery({ flags: { trapDisabled: true } }) }), () => world({ actor: gallery({ hp: 0 }) })]) {
      resetTriggerTrace(); info.mockClear();
      const w = make();
      await fireActionFinished(w.combat, w.goblin, deps());
      expect(has("src-no-token-or-inactive")).toBe(true);
    }
  });
  it("src-no-entries for the verifier's renamed gallery: the name differs from the reviewed hazard, and the trace says so", async () => {
    const w = world({ actor: gallery({ name: "zz Renamed Gallery", compendiumSource: SRC }) });
    await fireActionFinished(w.combat, w.goblin, deps({ executionResult: "moved", candidate: { type: "stride", cost: 1 } }));
    const l = lines().find((x) => x.includes("src-no-entries:"));
    expect(l).toContain("zz Renamed Gallery");
    expect(l).toContain("Poisoned Dart Gallery");
  });
  it("src-not-in-room when the creature is outside the room", async () => {
    const w = world({ at: [5000, 5000] });
    await fireActionFinished(w.combat, w.goblin, deps());
    expect(has("src-not-in-room")).toBe(true);
  });
  it("fire-sources reports how many hazards would fire (and one fires for the intact gallery)", async () => {
    const w = world();
    const d = deps();
    const out = await fireActionFinished(w.combat, w.goblin, d);
    expect(out.fired).toEqual([pack.name]);
    expect(lines().find((x) => x.includes("fire-sources:"))).toMatch(/sources=1/);
  });
});

describe("#3708 trace: the diagnosis gates", () => {
  it("why-empty-table when the loaded table has no on actionFinished row (the cache is [] before it loads)", async () => {
    const w = world({ actor: gallery({ name: "zz Renamed Gallery", compendiumSource: SRC }) });
    await fireActionFinished(w.combat, w.goblin, deps({ table: [] }));
    expect(has("why-empty-table")).toBe(true);
    expect(lines().find((x) => x.includes("why-empty-table:"))).toMatch(/rows=0/);
  });
  it("why-no-flagged-hazard names a hazard-type combatant that lacks the module's hazardCombatant flag", async () => {
    const w = world({ flagged: false });
    await fireActionFinished(w.combat, w.goblin, deps());
    const l = lines().find((x) => x.includes("why-no-flagged-hazard:"));
    expect(l).toContain("hazardTyped=1");
    expect(l).toContain("flagged=0");
  });
  it("why-cause + report-whispered for the renamed gallery (the verifier's setup)", async () => {
    const w = world({ actor: gallery({ name: "zz Renamed Gallery", compendiumSource: SRC }) });
    const d = deps();
    await fireActionFinished(w.combat, w.goblin, d);
    expect(d.whisper).toHaveBeenCalledTimes(1);
    expect(lines().find((x) => x.includes("why-cause:"))).toContain("renamed");
    expect(has("report-whispered")).toBe(true);
  });
  it("why-unresolved-source for a hazard with another name and a source that does not resolve", async () => {
    const w = world({ actor: gallery({ name: "zz Renamed Gallery", compendiumSource: "Compendium.pf2e.hazards.Actor.nope" }) });
    await fireActionFinished(w.combat, w.goblin, deps());
    const l = lines().find((x) => x.includes("why-unresolved-source:"));
    expect(l).toContain("nope");
  });
  it("why-other-source for the exact name with a source that resolves to another hazard", async () => {
    const w = world({ actor: gallery({ compendiumSource: "Compendium.pf2e.hazards.Actor.other" }) });
    await fireActionFinished(w.combat, w.goblin, deps({ sourceNameOf: () => "Some Other Hazard" }));
    expect(has("why-other-source")).toBe(true);
  });
  it("why-no-cause when the gallery is intact", async () => {
    const w = world();
    await fireActionFinished(w.combat, w.goblin, deps());
    expect(has("why-no-cause")).toBe(true);
  });
  it("why-skip-combatant when the diagnosis is given a hazard as the mover", () => {
    const w = world();
    whyBarrageSkipped(w.combat, w.h, deps());
    expect(has("why-skip-combatant")).toBe(true);
  });
  it("report-seen when a cause was already whispered this session, naming it", async () => {
    const w = world({ actor: gallery({ name: "zz Renamed Gallery", compendiumSource: SRC }) });
    const d = deps();
    await fireActionFinished(w.combat, w.goblin, d);
    await fireActionFinished(w.combat, w.goblin, d);
    expect(d.whisper).toHaveBeenCalledTimes(1);
    expect(lines().find((x) => x.includes("report-seen:"))).toContain("renamed");
  });
  it("report-failed when the whisper throws", async () => {
    const w = world({ actor: gallery({ name: "zz Renamed Gallery", compendiumSource: SRC }) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await fireActionFinished(w.combat, w.goblin, deps({ whisper: vi.fn(async () => { throw new Error("boom"); }) }));
    expect(has("report-failed")).toBe(true);
    warn.mockRestore();
  });
});

describe("#3708 trace: format, dedupe, and behaviour unchanged", () => {
  it("every line is one line, contains '#3708', and goes to console.info only", async () => {
    const w = world({ actor: gallery({ name: "zz Renamed Gallery", compendiumSource: SRC }) });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await fireActionFinished(w.combat, w.goblin, deps());
    expect(lines().length).toBeGreaterThan(2);
    for (const l of lines()) expect(l.includes("\n")).toBe(false);
    expect(warn).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
    warn.mockRestore(); err.mockRestore();
  });
  it("dedupes per reason and hazard id until reload", async () => {
    const w = world({ actor: gallery({ name: "zz Renamed Gallery", compendiumSource: SRC }) });
    const d = deps();
    for (let i = 0; i < 3; i += 1) await fireActionFinished(w.combat, w.goblin, d);
    for (const g of ["fire-enter", "src-no-entries", "why-cause", "fire-sources"]) expect(count(g), g).toBe(1);
    resetTriggerTrace();
    info.mockClear();
    await fireActionFinished(w.combat, w.goblin, d);
    expect(count("fire-enter")).toBe(1);
  });
  it("a detail function is only evaluated for a reason not yet reported, and a throwing detail or console never throws", () => {
    const detail = vi.fn(() => "x");
    traceTrigger("g", "id", detail);
    traceTrigger("g", "id", detail);
    expect(detail).toHaveBeenCalledTimes(1);
    expect(() => traceTrigger("g2", "id", () => { throw new Error("no"); })).not.toThrow();
    info.mockImplementation(() => { throw new Error("console gone"); });
    expect(() => traceTrigger("g3", "id", "x")).not.toThrow();
  });
  it("fired, whispers and the diagnosis whispers are identical with the trace on and with console.info throwing", async () => {
    const run = async () => {
      resetDiagnosisSession(); resetTriggerTrace(); resetHazardDriftWarnings();
      const a = world(), b = world({ actor: gallery({ name: "zz Renamed Gallery", compendiumSource: SRC }) });
      const da = deps(), db = deps();
      const ra = await fireActionFinished(a.combat, a.goblin, da);
      const rb = await fireActionFinished(b.combat, b.goblin, db);
      return [ra, rb, da.triggerTrap.mock.calls.length, db.triggerTrap.mock.calls.length, db.whisper.mock.calls.map((c) => c[0])];
    };
    const traced = await run();
    info.mockImplementation(() => { throw new Error("console gone"); });
    expect(await run()).toEqual(traced);
    expect(traced[0].fired).toEqual([pack.name]);
    expect(traced[1].fired).toEqual([]);
  });
});

describe("#3708 trace: recordAgentAction", () => {
  it("traceRecordAgentAction writes record-enter / record-stored naming the candidate and the result, deduped", () => {
    const w = world();
    traceRecordAgentAction("record-enter", w.goblin, { type: "stride", kind: "move", cost: 1 }, "moved", "stored=true");
    traceRecordAgentAction("record-stored", w.goblin, { type: "stride", kind: "move", cost: 1 }, "moved", "stored=true");
    traceRecordAgentAction("record-stored", w.goblin, { type: "stride", kind: "move", cost: 1 }, "moved");
    expect(count("record-enter")).toBe(1);
    expect(count("record-stored")).toBe(1);
    expect(lines().find((x) => x.includes("record-stored:"))).toMatch(/t-gob.*stride.*moved.*stored=true/);
  });
  it("combat-leaves-2.mjs traces on entry, on a describe failure, and once the record is stored (before the card render and fireActionFinished) (source pin)", () => {
    const s = src("combat-leaves-2.mjs");
    const body = s.slice(s.indexOf("export async function recordAgentAction("));
    const end = body.indexOf("\n}\n");
    const fn = body.slice(0, end);
    expect(fn.indexOf('traceRecordAgentAction("record-enter"')).toBeGreaterThan(-1);
    expect(fn.indexOf('traceRecordAgentAction("record-enter"')).toBeLessThan(fn.indexOf("describeAgentAction("));
    expect(fn).toMatch(/traceRecordAgentAction\("record-describe-failed"[\s\S]*?return;/);
    expect(fn.indexOf('traceRecordAgentAction("record-stored"')).toBeGreaterThan(-1);
    expect(fn.indexOf('traceRecordAgentAction("record-stored"')).toBeLessThan(fn.indexOf("await renderAgentTurnCard("));
    expect(fn).toContain("await fireActionFinished(combat, combatant, { executionResult, candidate })");
  });
});
