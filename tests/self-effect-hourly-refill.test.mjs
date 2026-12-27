import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { computeSelfEffectVocabularyEntries } from "../scripts/combat-leaves-4.mjs";
import { executeSelfEffectFeat } from "../scripts/combat-leaves-2.mjs";
import { computeTargetedSelfEffectVocabularyEntries, executeTargetedSelfEffectFeat } from "../scripts/combat-leaves-4.mjs";
import { resolveTargetedSelfEffectConfig } from "../scripts/targeted-feat-actions.mjs";
import { CHOICE_EFFECT_ALLOWLIST } from "../scripts/feat-effect-choices.mjs";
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

// ---- the pack's real frequencies of the self-effect feats (never the allow-list's note text) ----
const walk = (dir) => readdirSync(join(pf2e.packsDir, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : e.name.endsWith(".json") && e.name !== "_folders.json" ? [`${dir}/${e.name}`] : []));
const sluggify = (n) => String(n).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const packSelfEffectItems = () => [...walk("feats"), ...walk("actions")].map((f) => pack(f)).filter((d) => d.system?.selfEffect?.uuid);
const TIMED = /^PT(1M|10M|1H)$/;

// EVERY feat or action with a selfEffect whose frequency is PT1M / PT10M / PT1H (pf2e 8.7.2): the ones the world clock refills. A pack update that adds or
// changes one fails here, so the list is re-read (and the PR body's spot-check list refreshed) on purpose.
const TIMED_FEATS = [
  ["Armored Courage", 1, "PT1H"],
  ["Bold Defiance", 1, "PT10M"],
  ["Channel Divine Spark", 1, "PT1H"],
  ["Consolidated Overlay Panopticon", 1, "PT1H"],
  ["Dissolution's Sight", 1, "PT1H"],
  ["Enforce Oath", 1, "PT1H"],
  ["Envenom Fangs", 1, "PT1H"],
  ["Even the Odds", 1, "PT10M"],
  ["Fine Print", 1, "PT10M"],
  ["Fly on Shadowed Wings", 1, "PT1H"],
  ["Harness Natural Magic", 1, "PT10M"],
  ["Herald's Weapon", 1, "PT1H"],
  ["Heroic Defiance", 1, "PT10M"],
  ["Hone Claws", 1, "PT1H"],
  ["Howling Aspect", 1, "PT10M"],
  ["In Lightning, Life", 1, "PT10M"],
  ["Inspiring Recitation", 1, "PT1H"],
  ["Invigorating Breath", 1, "PT1H"],
  ["Invigorating Melody", 1, "PT10M"],
  ["Keep Up the Good Fight", 1, "PT1H"],
  ["Life-Giving Magic", 1, "PT1M"],
  ["Maiden's Mending", 1, "PT1M"],
  ["Mineral Deposits", 1, "PT1H"],
  ["Nanite Surge", 1, "PT1H"],
  ["One with the Spirits", 1, "PT1H"],
  ["Oni Form", 1, "PT10M"],
  ["Pain is Temporary", 1, "PT10M"],
  ["Premonition of Clarity", 1, "PT1H"],
  ["Ruthless Orator", 1, "PT1H"],
  ["Sacred Defense", 1, "PT1H"],
  ["Savor the Hunt", 1, "PT1H"],
  ["Sense Iniquity", 1, "PT1H"],
  ["Shadow Sight", 1, "PT1H"],
  ["Shield the Faithful", 1, "PT1H"],
  ["Soul Well", 1, "PT1H"],
  ["Spark Fist", 1, "PT1M"],
  ["Starlit Transformation", 1, "PT1H"],
  ["Stone Body", 1, "PT1H"],
  ["Strix Vengeance", 1, "PT10M"],
  ["Towering Presence", 1, "PT1H"],
  ["Turn to Mist", 1, "PT1H"],
  ["Wings of Bone and Sinew", 1, "PT1H"],
  ["Wrathful Presence", 1, "PT10M"],
];

describe("every self-effect feat on the timed path (pack values)", () => {
  it.skipIf(skip)("lists exactly the feats and actions with a selfEffect and a PT1M, PT10M or PT1H frequency", () => {
    const found = packSelfEffectItems().filter((d) => TIMED.test(d.system.frequency?.per ?? "")).map((d) => [d.name, d.system.frequency.max, d.system.frequency.per]);
    const key = (r) => r.join("|");
    expect(found.map(key).sort()).toEqual(TIMED_FEATS.map(key).sort());
    expect(TIMED_FEATS).toHaveLength(43);
  });
  it.skipIf(skip)("the allow-listed feats' real frequencies (the timed ones: Starlit Transformation, Inspiring Recitation, Herald's Weapon, Mineral Deposits)", () => {
    const items = new Map();
    for (const d of packSelfEffectItems()) items.set(d.system.slug ?? sluggify(d.name), d.system.frequency ?? null);
    const per = (slug) => (items.get(slug) ? `${items.get(slug).max}/${items.get(slug).per}` : null);
    expect(per("starlit-transformation")).toBe("1/PT1H");
    expect(per("inspiring-recitation")).toBe("1/PT1H");
    expect(per("heralds-weapon")).toBe("1/PT1H");
    expect(per("mineral-deposits")).toBe("1/PT1H");
    // not timed: refilled by pf2e itself (day at rest, turn at the next combatant's turn start) or no frequency
    expect(per("tail-toxin")).toBe("1/day");
    expect(per("memory-of-skill")).toBe("1/day");
    expect(per("hunt-runelord")).toBe("1/day");
    expect(per("ghost-strike")).toBeNull();
    expect(per("psi-strikes")).toBe("1/turn");
    expect(per("apparitions-enhancement")).toBe("1/turn");
    expect(per("divine-weapon")).toBe("1/turn");
    expect(per("prayer-touched-weapon")).toBe("1/turn");
    const timedAllowed = Object.keys(CHOICE_EFFECT_ALLOWLIST).filter((s) => TIMED.test(items.get(s)?.per ?? "")).sort();
    expect(timedAllowed).toEqual(["heralds-weapon", "inspiring-recitation", "mineral-deposits", "starlit-transformation"]);
  });
});

// ---- the targeted self-effect path (marks: Hunt Prey, Devise a Stratagem, ...) ----
const ENFORCE_OATH = "enforce-oath";
const STRIX = "strix-vengeance";
const targetedWorld = (slug, { frequency, stamp }, now) => {
  const file = [...walk("feats"), ...walk("actions")].find((f) => pack(f).name === (slug === ENFORCE_OATH ? "Enforce Oath" : "Strix Vengeance"));
  const doc = pack(file);
  const item = {
    id: `t-${slug}`, uuid: `Actor.a.Item.t-${slug}`, slug, name: doc.name, type: "feat",
    system: { ...structuredClone(doc.system), slug, frequency },
    flags: { pf2e: { rulesSelections: {} }, ...(stamp === undefined ? {} : { [MODULE]: { frequencyRefillAt: stamp } }) },
    getOriginData: () => ({ rollOptions: [] }), toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
  const effectName = doc.system.selfEffect.name;
  const effectFile = walk("feat-effects").find((f) => pack(f).name === effectName);
  const effect = pack(effectFile);
  globalThis.fromUuid = vi.fn(async () => ({ name: effect.name, slug: sluggify(effect.name), system: effect.system, toObject: () => ({ name: effect.name, type: "effect", flags: {}, system: structuredClone(effect.system) }) }));
  globalThis.game.time.worldTime = now;
  const actor = { type: "character", itemTypes: { action: [], feat: [item], effect: [] }, getActiveTokens: () => [{}], system: { actions: [] }, getRollOptions: () => [] };
  return { item, actor };
};
const OPP = [{ id: "o1", name: "Goblin", hasLineOfSight: true, tokenUuid: "Scene.s.Token.o1", distanceFeet: 10, actor: { system: { traits: { value: [] } } } }];

describe("the targeted self-effect path and the timed frequencies", () => {
  it.skipIf(skip)("exactly Enforce Oath (PT1H) and Strix Vengeance (PT10M) are timed feats that route through the targeted path", () => {
    const effects = new Map(walk("feat-effects").map((f) => pack(f)).map((d) => [d.name, d]));
    const routed = packSelfEffectItems()
      .filter((d) => TIMED.test(d.system.frequency?.per ?? ""))
      .filter((d) => effects.has(d.system.selfEffect.name))
      .filter((d) => resolveTargetedSelfEffectConfig({ slug: d.system.slug ?? sluggify(d.name), system: d.system }, { system: effects.get(d.system.selfEffect.name).system }))
      .map((d) => `${d.name}|${d.system.frequency.per}`)
      .sort();
    expect(routed).toEqual(["Enforce Oath|PT1H", "Strix Vengeance|PT10M"]);
  });
  it.skipIf(skip)("a spent PT1H targeted feat (Enforce Oath, sworn against the target) is not offered before its stamp and is offered once due", async () => {
    const spent = { max: 1, per: "PT1H", value: 0 };
    const ctx = { isSwornAgainst: () => true };
    const before = targetedWorld(ENFORCE_OATH, { frequency: spent, stamp: 5000 }, 4999);
    expect(await computeTargetedSelfEffectVocabularyEntries(before.actor, OPP, 3, ctx)).toEqual([]);
    const due = targetedWorld(ENFORCE_OATH, { frequency: spent, stamp: 5000 }, 5000);
    expect((await computeTargetedSelfEffectVocabularyEntries(due.actor, OPP, 3, ctx)).map((e) => e.itemId)).toEqual(["t-enforce-oath"]);
  });
  it.skipIf(skip)("a spent per-day or unstamped targeted feat stays unavailable", async () => {
    const w = targetedWorld(STRIX, { frequency: { max: 1, per: "PT10M", value: 0 } }, 99999);
    expect(await computeTargetedSelfEffectVocabularyEntries(w.actor, OPP, 3)).toEqual([]);
  });
  const runTargeted = async (frequency, stamp, now) => {
    const w = targetedWorld(STRIX, { frequency, stamp }, now);
    const c = makeCombatant({ id: "pc", gx: 0, gy: 0, disposition: 1, type: "character" });
    const foe = makeCombatant({ id: "o1", gx: 1, gy: 0, disposition: -1, type: "npc" });
    Object.assign(c.actor, { itemTypes: { action: [], feat: [w.item], effect: [] }, getActiveTokens: () => [{}], items: [w.item], createEmbeddedDocuments: vi.fn(async (_t, src) => src.map((x) => ({ ...x, id: "fx" }))) });
    c.token.uuid = "Scene.s.Token.pc";
    foe.token.uuid = "Scene.s.Token.o1";
    const combat = { id: "cb", round: 1, turn: 0, combatant: c, combatants: [c, foe], scene: { id: "s", grid: { size: 100, distance: 5 }, tokens: { contents: [c.token, foe.token] }, walls: { contents: [] } }, getFlag: () => undefined, setFlag: async () => {} };
    const result = await executeTargetedSelfEffectFeat(combat, c, { itemId: w.item.id, targetId: "o1" });
    return { result, updates: w.item.update.mock.calls.map((x) => x[0]) };
  };
  it.skipIf(skip)("the targeted spend stamps the hourly refill (PT10M here: +600) and spends from max when due; a day use would not stamp", async () => {
    const first = await runTargeted({ max: 1, per: "PT10M", value: 1 }, undefined, 1000);
    expect(first.result.performed).toBe(true);
    expect(first.updates).toEqual([{ "system.frequency.value": 0, [`flags.${MODULE}.frequencyRefillAt`]: 1600 }]);
    const due = await runTargeted({ max: 1, per: "PT10M", value: 0 }, 500, 1000);
    expect(due.updates).toEqual([{ "system.frequency.value": 0, [`flags.${MODULE}.frequencyRefillAt`]: 1600 }]);
    const none = await runTargeted({ max: 1, per: "PT10M", value: 0 }, 9000, 1000); // no use left and no refill due: nothing is spent (as before)
    expect(none.updates).toEqual([]);
    const day = await runTargeted({ max: 1, per: "day", value: 1 }, undefined, 1000);
    expect(day.updates).toEqual([{ "system.frequency.value": 0 }]);
  });
});
