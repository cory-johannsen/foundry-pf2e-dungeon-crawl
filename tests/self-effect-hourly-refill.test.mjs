import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { computeSelfEffectVocabularyEntries } from "../scripts/combat-leaves-4.mjs";
import { executeSelfEffectFeat } from "../scripts/combat-leaves-2.mjs";
import { installGlobals, makeCombatant } from "./helpers/feat-execution-fixture.mjs";

// #3335 follow-up: a PT1H self-effect feat (Inspiring Recitation, Herald's Weapon, Mineral Deposits, ...) refills by the world clock like
// every other hourly frequency (#3338, scripts/frequency-refill.mjs). Real pack feats and effects; frequency in the LIVE shape the verifier
// read: {value, max, per}; the refill stamp is the module flag `frequencyRefillAt` on the item.
const pf2e = checkPf2eDataDir();
const skip = pf2e.missing;
const pack = (rel) => JSON.parse(readFileSync(join(pf2e.packsDir, rel), "utf8"));
const MODULE = "pf2e-dungeon-crawl";
const FILES = {
  "inspiring-recitation": ["feats/archetype/lion-blade/inspiring-recitation.json", "feat-effects/effect-inspiring-recitation.json"],
  "heralds-weapon": ["feats/archetype/mortal-herald/heralds-weapon.json", "feat-effects/effect-heralds-weapon.json"],
  "memory-of-skill": ["feats/ancestry/samsaran/level-9/memory-of-skill.json", "feat-effects/effect-memory-of-skill.json"],
  "psi-strikes": ["feats/class/psychic/level-4/psi-strikes.json", "feat-effects/effect-psi-strikes.json"],
  "apparitions-enhancement": ["feats/class/animist/level-4/apparitions-enhancement.json", "feat-effects/effect-apparitions-enhancement.json"],
};

const SKILLS = Object.fromEntries(["acrobatics", "athletics", "deception", "intimidation", "medicine", "performance", "stealth", "thievery"].map((s) => [s, { label: s }]));
const featItem = (slug, { frequency, stamp } = {}) => {
  const doc = pack(FILES[slug][0]);
  const freq = frequency === undefined ? { ...doc.system.frequency, value: doc.system.frequency.max } : frequency;
  const item = {
    id: `feat-${slug}`, uuid: `Actor.a.Item.feat-${slug}`, slug, name: doc.name, type: "feat",
    system: { ...structuredClone(doc.system), slug, frequency: freq },
    flags: { pf2e: { rulesSelections: {} }, ...(stamp === undefined ? {} : { [MODULE]: { frequencyRefillAt: stamp } }) },
    getOriginData: () => ({ rollOptions: [] }), toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
  return item;
};
const effectDoc = (slug) => {
  const doc = pack(FILES[slug][1]);
  return { name: doc.name, slug: `effect-${slug}`, system: doc.system, uuid: `Compendium.pf2e.feat-effects.Item.${doc._id}`, toObject: () => ({ _id: doc._id, name: doc.name, type: "effect", img: doc.img, flags: {}, system: { ...structuredClone(doc.system), traits: { value: [] } } }) };
};
function world(slug, itemOpts, now) {
  const feat = featItem(slug, itemOpts);
  const c = makeCombatant({ id: "pc", gx: 0, gy: 0, disposition: 1, type: "character", action: [], feat: [feat], effect: [] });
  const a = c.actor;
  a.level = 9;
  a.items = [feat];
  a.skills = Object.fromEntries(Object.keys(SKILLS).map((s) => [s, { slug: s, rank: 1, mod: 5 }]));
  a.getRollOptions = () => ["self:level:9", ...Object.keys(SKILLS).map((s) => `skill:${s}:rank:1`)];
  a.combatant = c;
  a.system.actions = [{ type: "strike", slug: "fist", ready: true, item: { id: "f", slug: "fist", name: "Fist", type: "weapon", system: { damage: { dice: 1, die: "d4" }, runes: { striking: 0 } }, getRollOptions: () => [] } }];
  c.combat = { id: "cb", round: 1, turn: 0, combatants: [c], getFlag: () => undefined, setFlag: async () => {} };
  globalThis.game.time.worldTime = now;
  return { combatant: c, actor: a, feat };
}
const offered = async (w) => (await computeSelfEffectVocabularyEntries(w.actor, 3)).map((e) => e.itemId);

beforeEach(() => {
  installGlobals();
  globalThis.CONFIG.PF2E.skills = SKILLS;
  globalThis.fromUuid = vi.fn(async (uuid) => {
    const slug = Object.keys(FILES).find((s) => uuid === pack(FILES[s][0]).system.selfEffect.uuid || uuid === effectDoc(s).uuid);
    return slug ? effectDoc(slug) : null;
  });
});

describe("the five feats' frequency per values as the pack has them", () => {
  it.skipIf(skip)("Inspiring Recitation and Herald's Weapon PT1H, Memory of Skill day, Psi Strikes and Apparition's Enhancement turn", () => {
    const per = (s) => pack(FILES[s][0]).system.frequency;
    expect(per("inspiring-recitation")).toMatchObject({ max: 1, per: "PT1H" });
    expect(per("heralds-weapon")).toMatchObject({ max: 1, per: "PT1H" });
    expect(per("memory-of-skill")).toMatchObject({ max: 1, per: "day" });
    expect(per("psi-strikes")).toMatchObject({ max: 1, per: "turn" });
    expect(per("apparitions-enhancement")).toMatchObject({ max: 1, per: "turn" });
  });
});

describe("offer filter: an hourly self-effect feat refills by the world clock", () => {
  it.skipIf(skip)("a spent PT1H feat is not offered before the stamp and is offered once worldTime reaches it", async () => {
    const spent = { max: 1, per: "PT1H", value: 0 };
    expect(await offered(world("heralds-weapon", { frequency: spent, stamp: 5000 }, 4999))).toEqual([]);
    expect(await offered(world("heralds-weapon", { frequency: spent, stamp: 5000 }, 5000))).toEqual(["feat-heralds-weapon"]);
    expect(await offered(world("inspiring-recitation", { frequency: spent, stamp: 5000 }, 9000))).not.toEqual([]);
  });
  it.skipIf(skip)("a spent feat with no stamp (never spent through the module) stays unavailable, like a spent day feat", async () => {
    expect(await offered(world("heralds-weapon", { frequency: { max: 1, per: "PT1H", value: 0 } }, 99999))).toEqual([]);
    expect(await offered(world("memory-of-skill", { frequency: { max: 1, per: "day", value: 0 }, stamp: 1 }, 99999))).toEqual([]);
  });
  it.skipIf(skip)("a feat with a use left, and one with no frequency, are unaffected", async () => {
    expect(await offered(world("heralds-weapon", {}, 0))).toEqual(["feat-heralds-weapon"]);
    expect(await offered(world("heralds-weapon", { frequency: null }, 0))).toEqual(["feat-heralds-weapon"]);
  });
});

describe("spend: executeSelfEffectFeat stamps the hourly refill", () => {
  const run = async (w, choice) => {
    const result = await executeSelfEffectFeat(w.combatant, { itemId: w.feat.id, choice, replacesStance: null });
    return { result, updates: w.feat.update.mock.calls.map((c) => c[0]) };
  };
  it.skipIf(skip)("a PT1H spend stamps frequencyRefillAt = worldTime + 3600 and takes the use", async () => {
    const w = world("inspiring-recitation", {}, 1000);
    const { result, updates } = await run(w, { ruleIndex: 0, value: "athletics" });
    expect(result.performed).toBe(true);
    expect(updates).toEqual([{ "system.frequency.value": 0, [`flags.${MODULE}.frequencyRefillAt`]: 4600 }]);
  });
  it.skipIf(skip)("a due refill spends from max (the use came back), and re-stamps from the current clock", async () => {
    const w = world("heralds-weapon", { frequency: { max: 1, per: "PT1H", value: 0 }, stamp: 500 }, 1000);
    const { result, updates } = await run(w, { ruleIndex: 0, value: "fist" });
    expect(result.performed).toBe(true);
    expect(updates).toEqual([{ "system.frequency.value": 0, [`flags.${MODULE}.frequencyRefillAt`]: 4600 }]);
  });
  it.skipIf(skip)("a per-day feat spends exactly as before: one use, no stamp", async () => {
    const w = world("memory-of-skill", {}, 1000);
    w.actor.skills.thievery.rank = 0;
    const { result, updates } = await run(w, { ruleIndex: 0, value: "thievery" });
    expect(result.performed).toBe(true);
    expect(updates).toEqual([{ "system.frequency.value": 0 }]);
  });
  it.skipIf(skip)("a feat with a non-numeric use count keeps the old behaviour (nothing spent)", async () => {
    const w = world("memory-of-skill", { frequency: { max: 1, per: "day", value: undefined } }, 1000);
    w.actor.skills.thievery.rank = 0;
    const { updates } = await run(w, { ruleIndex: 0, value: "thievery" });
    expect(updates).toEqual([]);
  });
  it.skipIf(skip)("a spend with no use left and no refill due changes nothing (as before)", async () => {
    const w = world("heralds-weapon", { frequency: { max: 1, per: "PT1H", value: 0 }, stamp: 9000 }, 1000);
    const { updates } = await run(w, { ruleIndex: 0, value: "fist" });
    expect(updates).toEqual([]);
  });
});
