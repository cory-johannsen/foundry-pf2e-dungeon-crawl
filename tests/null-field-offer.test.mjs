import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { computeSelfEffectVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { executeSelfEffectFeat } from "../scripts/combat-leaves-2.mjs";
import { recordDamageTypes } from "../scripts/damage-types-taken.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

// #3317: Null Field (Living Nexus) is offered only while the actor is overflowing AND took energy damage in the last minute, one entry
// per recorded energy type. Real pack feat and effect files; the actor is live-shaped (itemTypes.effect holds an item with the pack slug).
const PACKS = requirePf2eDataDir().packsDir;
const pack = (...p) => JSON.parse(readFileSync(join(PACKS, ...p), "utf8"));
const feat = pack("feats", "archetype", "living-nexus", "level-10", "null-field.json");
const effect = pack("feat-effects", "effect-null-field.json");
const MODULE_ID = "pf2e-dungeon-crawl";

const featItem = () => ({
  id: "nf-id",
  uuid: "Actor.a.Item.nf-id",
  slug: "null-field",
  name: feat.name,
  type: "feat",
  system: { actionType: { value: "action" }, actions: { value: 1 }, selfEffect: { uuid: "Compendium.pf2e.feat-effects.Item.null-field" }, frequency: null, traits: structuredClone(feat.system.traits), description: { value: feat.system.description.value }, rules: [] },
  flags: { pf2e: { rulesSelections: {} } },
});
const overflowing = { id: "ov", type: "effect", slug: "effect-overflowing", system: { slug: "effect-overflowing", traits: { value: [] }, context: null } };
function mkActor({ effects = [] } = {}) {
  const flags = {};
  return {
    id: "a1",
    type: "character",
    system: { attributes: { hp: { value: 40, temp: 0, max: 60 } } },
    flags: { [MODULE_ID]: flags },
    getFlag: (m, k) => (m === MODULE_ID ? flags[k] : undefined),
    setFlag: vi.fn(async (m, k, v) => { flags[k] = structuredClone(v); }),
    getRollOptions: () => [],
    items: [],
    conditions: [],
    itemTypes: { action: [], feat: [featItem()], effect: effects },
    createEmbeddedDocuments: vi.fn(async () => []),
  };
}
let now;
beforeEach(() => {
  installGlobals();
  now = 9000;
  globalThis.game = { ...(globalThis.game ?? {}), time: { get worldTime() { return now; } }, combats: [] };
  globalThis.fromUuid = vi.fn(async () => ({ slug: "effect-null-field", system: structuredClone(effect.system), toObject: () => ({ _id: "src", name: effect.name, type: "effect", system: { ...structuredClone(effect.system), traits: { value: [] } } }) }));
});
const offered = async (a) => (await computeSelfEffectVocabularyEntries(a, 3)).map((e) => e.choice?.value).sort();

describe("Null Field is offered under both requirements, one entry per recorded energy type (#3317)", () => {
  it("overflowing plus recorded fire and cold: exactly those two entries", async () => {
    const a = mkActor({ effects: [overflowing] });
    await recordDamageTypes(a, ["fire", "cold", "slashing"], now - 10);
    expect(await offered(a)).toEqual(["cold", "fire"]);
  });
  it("refused without overflowing, without a record, with only physical damage, and once the record is 61 seconds old", async () => {
    const noEffect = mkActor();
    await recordDamageTypes(noEffect, ["fire"], now - 10);
    expect(await offered(noEffect)).toEqual([]);
    expect(await offered(mkActor({ effects: [overflowing] }))).toEqual([]);
    const physical = mkActor({ effects: [overflowing] });
    await recordDamageTypes(physical, ["slashing"], now - 10);
    expect(await offered(physical)).toEqual([]);
    const stale = mkActor({ effects: [overflowing] });
    await recordDamageTypes(stale, ["fire"], now - 61);
    expect(await offered(stale)).toEqual([]);
  });
  it("execution re-checks both the requirements and the pick against the record: a stale or unrecorded pick creates nothing", async () => {
    const a = mkActor({ effects: [overflowing] });
    await recordDamageTypes(a, ["fire"], now - 10);
    const combatant = { id: "c1", actor: a, token: { id: "t1", name: "T" } };
    const pick = (value) => ({ itemId: "nf-id", slug: "null-field", choice: { ruleIndex: 0, value, label: value } });
    await executeSelfEffectFeat(combatant, pick("cold")).catch(() => {});
    expect(a.createEmbeddedDocuments).not.toHaveBeenCalled(); // cold was not taken
    now += 100; // the fire record is now outside the minute
    await executeSelfEffectFeat(combatant, pick("fire")).catch(() => {});
    expect(a.createEmbeddedDocuments).not.toHaveBeenCalled();
    now = 9000;
    await executeSelfEffectFeat(combatant, pick("fire")).catch(() => {});
    expect(a.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
});
