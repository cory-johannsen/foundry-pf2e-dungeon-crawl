import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { validateHazardReactionTable, resetHazardDriftWarnings } from "../scripts/hazard-reactions.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { barrageSources } from "../scripts/hazard-action-trigger.mjs";
import { DIAGNOSIS_CAUSES, whyBarrageSkipped, reportSkips, resetDiagnosisSession } from "../scripts/hazard-trigger-diagnosis.mjs";
import { FakeCollection } from "./helpers/hazard-pack.mjs";

// #3708: why a joined Poisoned Dart Gallery did not fire. Fixtures: the REAL pack items in the live shape (items a Collection, flags behind getFlag,
// combatants as documents with getFlag, an UNLINKED synthetic token actor whose flags are reachable through getFlag AND plain `flags`).
//
// UNVERIFIED LIVE (pf2e 8.7.2 source says a hazard actor has NO `actor.slug` and NO `system.slug`; no live read has been done): every test marked
// "UNVERIFIED LIVE" injects the renamed-actor identity (`slugOf`, `sourceNameOf`, or the Continuous Barrage item signature) in a SHAPE DERIVED from
// source, not read from a world.
const load = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const TABLE = validateHazardReactionTable(load("data/hazard-reactions.json")).entries;
const { packsDir } = requirePf2eDataDir();
const pack = JSON.parse(readFileSync(`${packsDir}/hazards/poisoned-dart-gallery.json`, "utf8"));
const HF = "hazardCombatant";

function gallery({ name = pack.name, flags = {}, hp = 56, plainFlags = false, mutate, sourceId } = {}) {
  const items = new FakeCollection();
  for (const i of structuredClone(pack.items)) items.set(i._id, { id: i._id, ...i });
  mutate?.(items);
  const store = { ...flags };
  const actor = {
    id: "act-gallery", name, type: "hazard", items,
    system: { ...structuredClone(pack.system), attributes: { ...structuredClone(pack.system.attributes), hp: { value: hp, max: 56 } } },
    _stats: { compendiumSource: sourceId ?? null },
  };
  if (plainFlags) actor.flags = { "pf2e-dungeon-crawl": { ...store } };
  else actor.getFlag = (_m, k) => store[k];
  return actor;
}
const room = { x: 0, y: 0, width: 1000, height: 500, flags: { "pf2e-dungeon-crawl": { dungeonRoomBuilt: "r1" } } };
function creature(id, x, y) {
  const actor = { id: `a-${id}`, name: id, type: "npc", system: { attributes: { immunities: [] } } };
  return { id: `c-${id}`, tokenId: id, actorId: actor.id, name: id, actor, token: { id, x, y, width: 1, height: 1, name: id, actor, getFlag: () => undefined }, isDefeated: false, flags: {}, getFlag: () => undefined };
}
function hazardC(actor, { token = true } = {}) {
  return { id: "c-gallery", tokenId: "t-gallery", actorId: actor.id, name: actor.name, actor, token: token ? { id: "t-gallery", x: 800, y: 100, width: 1, height: 1, actor } : null, isDefeated: false, flags: { "pf2e-dungeon-crawl": { [HF]: true } }, getFlag: (_m, k) => (k === HF ? true : undefined) };
}
function world({ actor = gallery(), tiles = [room], token = true, joined = true, at = [200, 200] } = {}) {
  const goblin = creature("t-gob", ...at);
  const h = hazardC(actor, { token });
  return { goblin, h, combat: { id: "cmb", scene: { id: "scene", grid: { size: 100 }, tiles, tokens: new FakeCollection() }, combatants: [...(joined ? [h] : []), goblin] } };
}
const deps = (over = {}) => ({ table: TABLE, ...over });

beforeEach(() => { resetDiagnosisSession(); resetHazardDriftWarnings(); });

describe("#3708 the five causes", () => {
  it("lists exactly the five causes", () => {
    expect(DIAGNOSIS_CAUSES).toEqual(["no-token", "disabled", "destroyed", "renamed", "no-room"]);
  });
  it("no-token: a joined gallery whose combatant has no token", () => {
    const w = world({ token: false });
    expect(whyBarrageSkipped(w.combat, w.goblin, deps()).map((s) => s.cause)).toEqual(["no-token"]);
  });
  it("disabled: the trapDisabled flag through actor.getFlag, and through plain flags only (unlinked synthetic actor)", () => {
    for (const plainFlags of [false, true]) {
      const w = world({ actor: gallery({ flags: { trapDisabled: true }, plainFlags }) });
      expect(whyBarrageSkipped(w.combat, w.goblin, deps()).map((s) => s.cause), `plainFlags=${plainFlags}`).toEqual(["disabled"]);
    }
  });
  it("destroyed: hasHealth and hp 0 or below", () => {
    for (const hp of [0, -3]) {
      const w = world({ actor: gallery({ hp }) });
      expect(whyBarrageSkipped(w.combat, w.goblin, deps()).map((s) => s.cause)).toEqual(["destroyed"]);
    }
  });
  it("no-room: no module room under the hazard's centre (the real hazardAreaFor)", () => {
    const w = world({ tiles: [] });
    expect(whyBarrageSkipped(w.combat, w.goblin, deps()).map((s) => s.cause)).toEqual(["no-room"]);
  });
  it("no-room honours an injected hazardArea", () => {
    const w = world();
    const hazardArea = vi.fn(() => null);
    expect(whyBarrageSkipped(w.combat, w.goblin, deps({ hazardArea })).map((s) => s.cause)).toEqual(["no-room"]);
    expect(hazardArea).toHaveBeenCalled();
  });
  it("one skip carries the hazard combatant", () => {
    const w = world({ token: false });
    expect(whyBarrageSkipped(w.combat, w.goblin, deps())[0].hazardCombatant).toBe(w.h);
  });
});

describe("#3708 renamed (UNVERIFIED LIVE: the identity read)", () => {
  const renamed = (extra = {}) => world({ actor: gallery({ name: "Dart Gallery", ...extra }) });
  it("UNVERIFIED LIVE: a slugOf dep naming the compendium hazard reports a renamed actor", () => {
    const w = renamed();
    const skips = whyBarrageSkipped(w.combat, w.goblin, deps({ slugOf: () => "poisoned-dart-gallery" }));
    expect(skips.map((s) => s.cause)).toEqual(["renamed"]);
  });
  it("UNVERIFIED LIVE: actor.slug, then actor.system.slug, are read when no slugOf dep is given", () => {
    const a = renamed(); a.slug = "poisoned-dart-gallery";
    expect(whyBarrageSkipped(a.combat, a.goblin, deps()).map((s) => s.cause)).toEqual(["renamed"]);
    const b = renamed(); b.combat.combatants[0].actor.system.slug = "poisoned-dart-gallery";
    expect(whyBarrageSkipped(b.combat, b.goblin, deps()).map((s) => s.cause)).toEqual(["renamed"]);
  });
  it("UNVERIFIED LIVE: the sluggified compendium source name (sourceNameOf dep) reports a renamed actor", () => {
    const w = renamed({ sourceId: "Compendium.pf2e.hazards.Actor.lVqVDjXnHboMif7F" });
    const sourceNameOf = vi.fn(() => "Poisoned Dart Gallery");
    expect(whyBarrageSkipped(w.combat, w.goblin, deps({ sourceNameOf })).map((s) => s.cause)).toEqual(["renamed"]);
    expect(sourceNameOf).toHaveBeenCalledWith(expect.stringContaining("lVqVDjXnHboMif7F"));
  });
  it("UNVERIFIED LIVE: the actor still owning the reviewed Continuous Barrage item (real pack item and text hash) is a renamed gallery", () => {
    const w = renamed();
    expect(whyBarrageSkipped(w.combat, w.goblin, deps()).map((s) => s.cause)).toEqual(["renamed"]);
  });
  it("a different hazard entirely (no matching slug, source or Barrage item) is not reported", () => {
    const w = world({ actor: gallery({ name: "Spiked Pit", mutate: (items) => { for (const i of [...items]) if (i.name === "Continuous Barrage") items.delete(i.id); } }) });
    expect(whyBarrageSkipped(w.combat, w.goblin, deps({ slugOf: () => "spiked-pit", sourceNameOf: () => "Spiked Pit" }))).toEqual([]);
  });
  it("the renamed report names the hazard, the current name and the expected name", async () => {
    const w = renamed();
    const whisper = vi.fn();
    await reportSkips(whyBarrageSkipped(w.combat, w.goblin, deps()), { whisper });
    const html = whisper.mock.calls[0][0];
    expect(html).toContain("Dart Gallery");
    expect(html).toContain("Poisoned Dart Gallery");
  });
});

describe("#3708 silent by design", () => {
  it("a creature outside the room produces nothing", () => {
    const w = world({ at: [5000, 5000] });
    expect(whyBarrageSkipped(w.combat, w.goblin, deps())).toEqual([]);
  });
  it("an unjoined hazard (no hazard combatant) produces nothing", () => {
    const w = world({ joined: false, token: false });
    expect(whyBarrageSkipped(w.combat, w.goblin, deps())).toEqual([]);
  });
  it("a hazard combatant as the acting creature, a combatant with no token, and no combat produce nothing", () => {
    const w = world({ token: false });
    expect(whyBarrageSkipped(w.combat, w.h, deps())).toEqual([]);
    expect(whyBarrageSkipped(w.combat, { ...w.goblin, token: null }, deps())).toEqual([]);
    expect(whyBarrageSkipped(null, w.goblin, deps())).toEqual([]);
  });
  it("a gallery that fires normally produces nothing, and barrageSources still returns it", () => {
    const w = world();
    expect(whyBarrageSkipped(w.combat, w.goblin, deps())).toEqual([]);
    expect(barrageSources(w.combat, w.goblin, { table: TABLE })).toHaveLength(1);
  });
  it("any other hazard is never diagnosed, even with no token", () => {
    const w = world({ token: false, actor: gallery({ name: "Spiked Pit", mutate: (items) => { for (const i of [...items]) if (i.name === "Continuous Barrage") items.delete(i.id); } }) });
    expect(whyBarrageSkipped(w.combat, w.goblin, deps())).toEqual([]);
  });
  it("a hazard whose reviewed entry is not the actionFinished kind (Dance Of Death, approachesWithin) is never diagnosed", () => {
    const w = world({ token: false, actor: gallery({ name: "Dance Of Death", mutate: (items) => { for (const i of [...items]) if (i.name === "Continuous Barrage") items.delete(i.id); } }) });
    expect(TABLE.some((e) => e.hazard === "Dance Of Death" && e.trigger.kind !== "actionFinished")).toBe(true);
    expect(whyBarrageSkipped(w.combat, w.goblin, deps())).toEqual([]);
  });
  it("one unreadable hazard does not hide a second joined gallery's problem", () => {
    const w = world({ token: false });
    const bad = hazardC(gallery());
    bad.id = "c-bad";
    Object.defineProperty(bad, "actor", { get() { throw new Error("boom"); } });
    w.combat.combatants.unshift(bad);
    expect(whyBarrageSkipped(w.combat, w.goblin, deps()).map((s) => s.cause)).toEqual(["no-token"]);
  });
  it("the changed-text case is not a cause, and diagnosing does not consume its drift memo", () => {
    const w = world({ actor: gallery({ mutate: (items) => { const i = items.find((x) => x.name === "Continuous Barrage"); i.system.description.value += "<p>changed</p>"; } }) });
    expect(whyBarrageSkipped(w.combat, w.goblin, deps())).toEqual([]);
    const onDrift = vi.fn();
    barrageSources(w.combat, w.goblin, { table: TABLE, onDrift });
    expect(onDrift).toHaveBeenCalledTimes(1);
  });
  it("an unreadable actor or combat never throws", () => {
    const w = world();
    Object.defineProperty(w.h, "actor", { get() { throw new Error("boom"); } });
    expect(() => whyBarrageSkipped(w.combat, w.goblin, deps())).not.toThrow();
    expect(() => whyBarrageSkipped({ combatants: 5 }, w.goblin, deps())).not.toThrow();
  });
});

describe("#3708 reportSkips", () => {
  it("posts one whisper per cause naming the hazard, once per session", async () => {
    const w = world({ token: false });
    const whisper = vi.fn();
    const skips = whyBarrageSkipped(w.combat, w.goblin, deps());
    expect(await reportSkips(skips, { whisper })).toEqual(["no-token"]);
    expect(await reportSkips(skips, { whisper })).toEqual([]);
    expect(whisper).toHaveBeenCalledTimes(1);
    expect(whisper.mock.calls[0][0]).toContain("Poisoned Dart Gallery");
  });
  it("a different cause on the same hazard posts again; resetDiagnosisSession clears", async () => {
    const whisper = vi.fn();
    const a = world({ token: false }), b = world({ actor: gallery({ hp: 0 }) });
    await reportSkips(whyBarrageSkipped(a.combat, a.goblin, deps()), { whisper });
    await reportSkips(whyBarrageSkipped(b.combat, b.goblin, deps()), { whisper });
    expect(whisper).toHaveBeenCalledTimes(2);
    resetDiagnosisSession();
    await reportSkips(whyBarrageSkipped(a.combat, a.goblin, deps()), { whisper });
    expect(whisper).toHaveBeenCalledTimes(3);
  });
  it("each cause has its own wording naming the fix", async () => {
    const texts = new Set();
    for (const w of [world({ token: false }), world({ actor: gallery({ flags: { trapDisabled: true } }) }), world({ actor: gallery({ hp: 0 }) }), world({ tiles: [] }), world({ actor: gallery({ name: "Dart Gallery" }) })]) {
      const whisper = vi.fn();
      await reportSkips(whyBarrageSkipped(w.combat, w.goblin, deps()), { whisper });
      expect(whisper).toHaveBeenCalledTimes(1);
      texts.add(whisper.mock.calls[0][0]);
      resetDiagnosisSession();
    }
    expect(texts.size).toBe(5);
  });
  it("a throwing whisper does not throw, is not marked seen, and is retried", async () => {
    const w = world({ token: false });
    const skips = whyBarrageSkipped(w.combat, w.goblin, deps());
    const bad = vi.fn(async () => { throw new Error("no chat"); });
    expect(await reportSkips(skips, { whisper: bad })).toEqual([]);
    const good = vi.fn();
    expect(await reportSkips(skips, { whisper: good })).toEqual(["no-token"]);
  });
  it("deps.seen is the test seam for the once-per-session set; empty or malformed skips post nothing", async () => {
    const whisper = vi.fn();
    const seen = new Set();
    const w = world({ token: false });
    await reportSkips(whyBarrageSkipped(w.combat, w.goblin, deps()), { whisper, seen });
    expect([...seen]).toEqual(["act-gallery|no-token"]);
    expect(await reportSkips([], { whisper })).toEqual([]);
    expect(await reportSkips(undefined, { whisper })).toEqual([]);
    expect(await reportSkips([{}], { whisper })).toEqual([]);
  });
});
