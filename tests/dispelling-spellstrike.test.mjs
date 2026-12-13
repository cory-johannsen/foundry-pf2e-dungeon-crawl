// #2226: Dispelling Spellstrike (Magus 16, 3 actions): a Spellstrike that, on a hit, also counteracts one spell effect on the target at
// rank ceil(level / 2), with the system's own counteract statistic (SpellPF2e/entry `counteraction`, pf2e 8.7.2) as the modifier.
// Effects carry the live shape (derived `remainingDuration`, `origin` getter with a spellcasting Collection, a uuid-string origin actor).
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { dispelLine } from "../scripts/combat-primitives.mjs";
import { MAGUS_FEATS, findMagusFeat } from "../scripts/spellstrike.mjs";
import { sideActorUuids, dispellablePlan, dispellingSpellstrikePlan, counteractModifier, applyDispellingSpellstrike } from "../scripts/dispelling-spellstrike.mjs";

const SLICE = JSON.parse(readFileSync(new URL("./fixtures/magus-spellstrike-slice.json", import.meta.url), "utf8")).items;
const realFeat = () => ({ id: "f", ...structuredClone(SLICE.find((i) => i.slug === "dispelling-spellstrike")) });

const collection = (list) => Object.assign(list, { contents: list, get: (id) => list.find((e) => e.id === id) });
/** A live-shaped spell effect: the origin actor a uuid string, `origin` the caster document with a spellcasting Collection. */
function effect({ name = "Mage Armor", rank = 1, originUuid = "Actor.caster", dc = 18, remaining = 3600, del = vi.fn(async () => {}) } = {}) {
  return {
    name, delete: del,
    system: { rank: { value: rank }, context: { origin: { actor: originUuid, item: "I", spellcasting: { id: "sc1" }, rollOptions: ["item:type:spell"] } } },
    remainingDuration: { remaining },
    get origin() { return { spellcasting: collection([{ id: "sc1", statistic: { dc: { value: dc } } }]) }; },
  };
}
const targetWith = (...effects) => ({ id: "orc", name: "Orc", isDefeated: false, token: { disposition: -1 }, actor: { uuid: "Actor.orc", itemTypes: { effect: effects, condition: [] } } });
const magus = (level = 16) => ({ id: "mag", name: "Magus", token: { disposition: 1 }, actor: { uuid: "Actor.mag", system: { details: { level: { value: level } } } } });
const combatOf = (...cs) => ({ combatants: cs });
const entryWith = (mod = 18) => ({ counteraction: { check: { mod } }, statistic: { check: { mod: mod + 1 } } });
const rollOf = (counteracted, { total = 25, degree = "success" } = {}) => ({ roll: 12, total, degree, counteracted });

describe("the table entry (#2226)", () => {
  it("is kind dispelling with the four pins, and the real 8.7.2 item matches it", () => {
    const e = MAGUS_FEATS.get("dispelling-spellstrike");
    expect(e.kind).toBe("dispelling");
    expect(e.verifiedText).toHaveLength(4);
    expect(findMagusFeat(realFeat())?.kind).toBe("dispelling");
    expect(realFeat().system.actions.value).toBe(3);
    expect(realFeat().system.actionType.value).toBe("action");
  });
  it("a drifted text disables it", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = realFeat();
    f.system.description.value = "<p>Your Spellstrike is charged.</p><p>Make a Spellstrike.</p>";
    expect(findMagusFeat(f)).toBeNull();
  });
});

describe("sideActorUuids and the plan (#2226)", () => {
  it("the actor uuids of every combatant sharing the Magus's disposition", () => {
    const m = magus(); const ally = { id: "a", token: { disposition: 1 }, actor: { uuid: "Actor.ally" } }; const foe = targetWith();
    expect(sideActorUuids(combatOf(m, ally, foe), m).sort()).toEqual(["Actor.ally", "Actor.mag"]);
  });
  it("chooses the highest-rank effect and reads its counteract DC", () => {
    const plan = dispellablePlan(targetWith(effect({ name: "Mage Armor", rank: 1 }), effect({ name: "Haste", rank: 3, dc: 22 })).actor, []);
    expect(plan.chosen.effect.name).toBe("Haste");
    expect(plan.dc).toBe(22);
  });
  it("null with nothing dispellable, only the Magus's side's effects, or an unknown DC", () => {
    expect(dispellablePlan(targetWith().actor, [])).toBeNull();
    expect(dispellablePlan(targetWith(effect({ originUuid: "Actor.mag" })).actor, ["Actor.mag"])).toBeNull();
    const noDc = effect(); Object.defineProperty(noDc, "origin", { get: () => ({ spellcasting: null, system: {} }) });
    vi.spyOn(console, "debug").mockImplementation(() => {});
    expect(dispellablePlan(targetWith(noDc).actor, [])).toBeNull();
    expect(dispellablePlan(null, [])).toBeNull();
  });
  it("a bare compendium-shaped effect (no derived getters) has no DC and is skipped", () => {
    const bare = { name: "Bare", system: { rank: { value: 1 }, context: { origin: { actor: "Actor.x", spellcasting: { id: "s" }, rollOptions: [] } } } };
    vi.spyOn(console, "debug").mockImplementation(() => {});
    expect(dispellablePlan(targetWith(bare).actor, [])).toBeNull();
  });
  it("dispellingSpellstrikePlan builds the side from the combat", () => {
    const m = magus(); const t = targetWith(effect({ originUuid: "Actor.mag" }), effect({ name: "Haste", rank: 3 }));
    expect(dispellingSpellstrikePlan(combatOf(m, t), m, t).chosen.effect.name).toBe("Haste");
    const only = targetWith(effect({ originUuid: "Actor.mag" }));
    expect(dispellingSpellstrikePlan(combatOf(m, only), m, only)).toBeNull();
  });
});

describe("counteractModifier (#2226)", () => {
  it("prefers the spell's own counteraction, then the entry's, then the entry's check modifier", () => {
    expect(counteractModifier({ spell: { counteraction: { check: { mod: 21 } } }, entry: entryWith(18) })).toBe(21);
    expect(counteractModifier({ spell: {}, entry: entryWith(18) })).toBe(18);
    expect(counteractModifier({ spell: {}, entry: { statistic: { check: { mod: 15 } } } })).toBe(15);
  });
  it("skips a non-finite or throwing source and is null when none is readable", () => {
    const throwing = { get counteraction() { throw new Error("no actor"); } };
    expect(counteractModifier({ spell: throwing, entry: entryWith(17) })).toBe(17);
    expect(counteractModifier({ spell: { counteraction: { check: { mod: NaN } } }, entry: { counteraction: { check: { mod: "9" } } } })).toBeNull();
    expect(counteractModifier({})).toBeNull();
  });
});

describe("applyDispellingSpellstrike (#2226)", () => {
  const run = async ({ level = 16, outcome = "success", eff = effect(), roll = rollOf(true), del, entry = entryWith(18), spell = {} } = {}) => {
    const m = magus(level); const t = targetWith(eff);
    const rollCounteract = vi.fn(() => roll);
    const deleteEffect = del ?? vi.fn(async () => {});
    const out = await applyDispellingSpellstrike(combatOf(m, t), m, t, { entry, spell, outcomes: [outcome] }, { rollCounteract, deleteEffect });
    return { out, rollCounteract, deleteEffect, t };
  };
  it("a hit counteracts at ceil(level/2) with the system's modifier against the effect's DC, and removes it on a success", async () => {
    const { out, rollCounteract, deleteEffect } = await run({ level: 16, eff: effect({ rank: 2, dc: 19 }) });
    expect(rollCounteract).toHaveBeenCalledWith(expect.objectContaining({ modifier: 18, dc: 19, counteractorRank: 8, targetRank: 2 }));
    expect(deleteEffect).toHaveBeenCalledTimes(1);
    expect(out.line).toMatch(/Dispelling Spellstrike.*Mage Armor.*25 vs DC 19.*success.*dispelled/);
  });
  it("level 17 counteracts at rank 9; a critical hit counteracts too", async () => {
    const a = await run({ level: 17, outcome: "criticalSuccess" });
    expect(a.rollCounteract).toHaveBeenCalledWith(expect.objectContaining({ counteractorRank: 9 }));
  });
  it("a miss or a critical failure rolls nothing", async () => {
    for (const outcome of ["failure", "criticalFailure"]) {
      const { out, rollCounteract } = await run({ outcome });
      expect(rollCounteract).not.toHaveBeenCalled();
      expect(out).toMatchObject({ line: null, gmLines: [] });
    }
  });
  it("a failed counteract leaves the effect and says it holds", async () => {
    const { out, deleteEffect } = await run({ roll: rollOf(false, { total: 8, degree: "failure" }) });
    expect(deleteEffect).not.toHaveBeenCalled();
    expect(out.line).toMatch(/Mage Armor holds/);
  });
  it("a delete failure is reported and never thrown", async () => {
    const { out } = await run({ del: vi.fn(async () => { throw new Error("locked"); }) });
    expect(out.line).toMatch(/counteracted, but removing it failed \(locked\); remove it by hand/);
  });
  it("an effect that ended before the counteract gives a GM line and no roll", async () => {
    const m = magus(); const t = targetWith();
    const rollCounteract = vi.fn();
    const out = await applyDispellingSpellstrike(combatOf(m, t), m, t, { entry: entryWith(), spell: {}, outcomes: ["success"] }, { rollCounteract });
    expect(rollCounteract).not.toHaveBeenCalled();
    expect(out.gmLines.join(" ")).toMatch(/nothing to counteract/);
  });
  it("an unreadable counteract modifier is a GM line and no roll", async () => {
    const { out, rollCounteract } = await run({ entry: {}, spell: {} });
    expect(rollCounteract).not.toHaveBeenCalled();
    expect(out.gmLines.join(" ")).toMatch(/modifier/);
  });
  it("never throws on garbage", async () => {
    await expect(applyDispellingSpellstrike(null, null, null, null)).resolves.toMatchObject({ line: null });
  });
});

describe("dispelLine's generalised wording (#2226)", () => {
  const result = { counteracted: true, removed: true, roll: { total: 25, degree: "success" } };
  it("the NPC Dispelling Strike keeps 'Dispel Magic'; Dispelling Spellstrike says 'counteract'", () => {
    expect(dispelLine("Ogre's Dispelling Strike", "Haste", 20, result)).toBe("Ogre's Dispelling Strike: Dispel Magic on Haste (25 vs DC 20, success) -- Haste is dispelled");
    expect(dispelLine("Dispelling Spellstrike", "Haste", 20, result, "counteract")).toContain("counteract on Haste");
  });
});
