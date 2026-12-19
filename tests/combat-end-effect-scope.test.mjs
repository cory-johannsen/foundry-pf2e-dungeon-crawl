// #2878: which module effects the combat-end sweep (cleanupAgentSelfEffectsPass) removes. Every source below is built by the REAL creation
// function, then swept through the REAL pass. Combat-scoped (rounds with an initiative-based turn-start / turn-end expiry) -> removed; persistent
// (minutes / hours / days, rounds with a null or round-end expiry: world time) -> kept. Pack effects: tests/fixtures/effect-duration-shapes-real.json (pf2e 8.7.2 bestiary-effects,
// descriptions stripped) and effect-scraping-clamor.json; durations by unit there: rounds, minutes, unlimited, encounter.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { installGlobals, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";
import { cleanupAgentSelfEffectsPass } from "../scripts/combat-leaves-3.mjs";
import {
  agentSelfEffectSource, finalShotAftermathSource, tinkerFallbackEffectSource, applyBestiaryEffect, applyNpcExtractBones,
} from "../scripts/combat-leaves.mjs";
import { anchoriteQuickenedSource } from "../scripts/npc-ambush.mjs";
import { restrictedQuickenedSource } from "../scripts/hear-and-understand.mjs";
import { buildArcaneShroudEffect } from "../scripts/arcane-shroud.mjs";
import { withRolledDuration } from "../scripts/forced-strike.mjs";
import { createTimedEffectFromRules, applyOutcomeEffects } from "../scripts/save-outcome-effects.mjs";
import { grantDrainEffect } from "../scripts/npc-drain-apply.mjs";
import { mountSpeedEffectSource } from "../scripts/mount.mjs";
import { smotheringBlindSource } from "../scripts/smothering-grasp.mjs";
import { siegebreakerEffectSource } from "../scripts/siegebreaker.mjs";
import { buildImmunityEffectSource } from "../scripts/immunity-effect.mjs";

const load = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8"));
const SHAPES = load("effect-duration-shapes-real.json");
const CLAMOR = load("effect-scraping-clamor.json"); // 1 round, turn-start
const doc = (d) => ({ toObject: () => structuredClone(d), uuid: `Compendium.test.${d.name}`, slug: d.name });

/** Foundry's Collection iterates its values (a Map iterates entries). */
class Collection extends Map {
  [Symbol.iterator]() { return this.values(); }
}

/** Live shape: an EffectPF2e keeps its data in `_source`; `system`/`flags` are getters, `id` is the stored id. */
class LiveEffect {
  constructor(id, data) { this._source = { ...structuredClone(data), _id: id }; }
  get id() { return this._source._id; }
  get name() { return this._source.name; }
  get type() { return "effect"; }
  get system() { return this._source.system; }
  get flags() { return this._source.flags ?? {}; }
}
const plain = (id, data) => ({ ...structuredClone(data), id, flags: structuredClone(data.flags ?? {}) });

let created;
let deleted;
let actor;
let combatant;
beforeEach(() => {
  installGlobals();
  created = [];
  deleted = [];
  actor = {
    id: "a1", uuid: "Actor.a1", name: "Subject", level: 5, itemTypes: { effect: [] }, system: { attributes: { hp: { temp: 0 } } },
    update: vi.fn(async () => {}),
    createEmbeddedDocuments: vi.fn(async (_t, sources) => { created.push(...sources); return sources.map((s, i) => ({ ...s, id: `n${created.length}${i}`, uuid: `Actor.a1.Item.n${i}` })); }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { deleted.push(...ids); return []; }),
  };
  combatant = { id: "c1", actor, token: { uuid: "Scene.s.Token.t" }, initiative: 12, name: "Subject" };
  globalThis.game.packs = { get: () => null };
});

/** Sweeps the effects `created` holds, in `shape` ("plain" or "live"), through the real pass; the ids it deleted. */
async function sweep(shape) {
  const make = shape === "live" ? (i, s) => new LiveEffect(`e${i}`, s) : (i, s) => plain(`e${i}`, s);
  actor.itemTypes.effect = created.map((s, i) => make(i, s));
  deleted.length = 0;
  await cleanupAgentSelfEffectsPass({ combatants: new Collection([["c1", combatant]]) });
  return deleted.map((id) => created[Number(id.slice(1))].name);
}

const ctxFor = (extra = {}) => ({ combatant, item: { name: "Ability", uuid: "Item.i", img: "i.svg", system: { traits: { value: [] } }, getOriginData: () => ({ rollOptions: [] }) }, target: combatant, ...extra });
const itemOf = () => ctxFor().item;
const agentFlags = { [MODULE_ID]: { agentSelfEffect: true } };

// [label, async build() that pushes into `created`]
const COMBAT_SCOPED = [
  ["Final Shot aftermath (1 round, turn-start)", async () => created.push(finalShotAftermathSource(combatant, { name: "Final Shot" }))],
  ["All This Has Happened Before Quickened (1 round)", async () => created.push(anchoriteQuickenedSource())],
  ["Bellowing Command Quickened (until the end of the ally's next turn)", async () => created.push(restrictedQuickenedSource({ name: "Boss", abilityName: "Bellowing Command", restrictTo: ["step", "stride"], round: 2 }))],
  ["Arcane Shroud (until the end of your next turn), hand-built", async () => created.push(buildArcaneShroudEffect({ slug: "invisibility", level: 14 }))],
  ["Arcane Shroud, pack-shaped", async () => created.push(buildArcaneShroudEffect({ slug: "fleet-step", level: 14, source: { name: "Spell Effect: Fleet Step", type: "effect", system: { rules: [], duration: { value: 1, unit: "minutes", expiry: "turn-start", sustained: false } }, flags: {} } }))],
  ["pack effect, 1 round turn-start, via agentSelfEffectSource", async () => created.push(agentSelfEffectSource(combatant, itemOf(), doc(CLAMOR)))],
  ["real pack effect: rounds + turn-start (Accelerating Inquest)", async () => created.push(agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.roundsTurnStart)))],
  ["pack effect, 1 round turn-end, via agentSelfEffectSource", async () => created.push(agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.roundsTurnEnd)))],
  ["pack unlimited effect ended 'until the end of its turn' (Bully's Rage)", async () => created.push(agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.unlimited), combatant, { until: "endOfTurn" }))],
  ["NPC ability effect, 6 seconds, agent-tagged (createTimedEffectFromRules)", async () => { await createTimedEffectFromRules(combatant, itemOf(), combatant, [], 6, { name: "six", flags: agentFlags }); }],
  ["NPC ability effect, 18 seconds = 3 rounds", async () => { await createTimedEffectFromRules(combatant, itemOf(), combatant, [], 18, { name: "eighteen", flags: agentFlags }); }],
  ["Stoke the Fervent forced Strike, rolled 2d4 rounds", async () => created.push(withRolledDuration(agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.minutes)), 5))],
  ["bestiary effect with a computed duration in rounds (Inhale Light)", async () => {
    globalThis.game.packs = { get: () => ({ getIndex: async () => [{ _id: "x1", name: SHAPES.minutes.name }], getDocument: async () => doc(SHAPES.minutes) }) };
    await applyBestiaryEffect(combatant, itemOf(), combatant, SHAPES.minutes.name, { flags: agentFlags, durationRounds: 3 });
  }],
  ["bestiary effect, 1 round turn-end, agent-tagged (Sixfold Flurry AC)", async () => {
    globalThis.game.packs = { get: () => ({ getIndex: async () => [{ _id: "x1", name: SHAPES.roundsTurnEnd.name }], getDocument: async () => doc(SHAPES.roundsTurnEnd) }) };
    await applyBestiaryEffect(combatant, itemOf(), combatant, SHAPES.roundsTurnEnd.name, { flags: agentFlags });
  }],
  ["drain-granted pack effect, rounds", async () => {
    globalThis.fromUuid = vi.fn(async () => doc(CLAMOR));
    await grantDrainEffect(combatant, "Compendium.pf2e.bestiary-effects.Item.x");
  }],
  ["save outcome grantEffect, pack effect in rounds", async () => {
    await applyOutcomeEffects(ctxFor({ fromUuid: async () => doc(CLAMOR) }), [{ kind: "grantEffect", name: CLAMOR.name, uuid: "Compendium.x.y" }]);
  }],
  ["save outcome spellEffect, pack effect in rounds", async () => {
    globalThis.game.packs = { get: () => ({ getIndex: async () => [{ _id: "s1", name: "Spell Effect: Test" }], getDocument: async () => doc({ ...SHAPES.roundsTurnEnd, name: "Spell Effect: Test" }) }) };
    await applyOutcomeEffects(ctxFor(), [{ kind: "spellEffect", spellName: "Test" }]);
  }],
  ["Siegebreaker stance (#2284, already flagged)", async () => created.push(siegebreakerEffectSource({ initiative: 12, worldTime: 100 }))],
  ["immunity mirror, 18 seconds (3 rounds, turn-start) (#2906)", async () => created.push(buildImmunityEffectSource({ abilityName: "Roar", sourceName: "Dragon", sourceActor: actor, item: itemOf(), window: { kind: "seconds", seconds: 18 }, key: "k" }))],
  ["immunity mirror (until the source's turn)", async () => created.push(buildImmunityEffectSource({ abilityName: "Roar", sourceName: "Dragon", sourceActor: actor, item: itemOf(), window: { kind: "untilSourceTurn" }, key: "k" }))],
];

const PERSISTENT = [
  ["pack effect, 1 minute (world time)", async () => created.push(agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.minutes)))],
  ["NPC ability effect, 1 minute", async () => { await createTimedEffectFromRules(combatant, itemOf(), combatant, [], 60, { name: "minute", flags: agentFlags }); }],
  ["NPC ability effect, 1 hour", async () => { await createTimedEffectFromRules(combatant, itemOf(), combatant, [], 3600, { name: "hour", flags: agentFlags }); }],
  ["NPC ability effect, 1 day", async () => { await createTimedEffectFromRules(combatant, itemOf(), combatant, [], 86400, { name: "day", flags: agentFlags }); }],
  // #2906: an immunity window of minutes / hours / days lasts its stated duration whatever happens to the encounter.
  ["immunity mirror, 1 minute window (#2906)", async () => created.push(buildImmunityEffectSource({ abilityName: "Roar", sourceName: "Dragon", sourceActor: actor, item: itemOf(), window: { kind: "seconds", seconds: 60 }, key: "k" }))],
  ["immunity mirror, 1 hour window (#2906)", async () => created.push(buildImmunityEffectSource({ abilityName: "Roar", sourceName: "Dragon", sourceActor: actor, item: itemOf(), window: { kind: "seconds", seconds: 3600 }, key: "k" }))],
  ["immunity mirror, 1 day window (#2906)", async () => created.push(buildImmunityEffectSource({ abilityName: "Roar", sourceName: "Dragon", sourceActor: actor, item: itemOf(), window: { kind: "seconds", seconds: 86400 }, key: "k" }))],
  ["Tinker fallback, +1 for 1 minute", async () => created.push(tinkerFallbackEffectSource(combatant, itemOf(), combatant))],
  // #2878 ruling: the key is an INITIATIVE-based expiry (turn-start / turn-end) on a duration in rounds. rounds + null expiry or round-end
  // expires by world time alone (pf2e calculateRemainingDuration) and a minutes/hours/days effect is world time whatever its expiry.
  ["rounds + null expiry (pack has none; synthetic) via agentSelfEffectSource", async () => created.push(agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.roundsNullExpirySynthetic)))],
  ["real pack effect: rounds + round-end (Bone Dance)", async () => created.push(agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.roundsRoundEnd)))],
  ["real pack effect: days + turn-start", async () => created.push(agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.daysTurnStart)))],
  ["real pack effect: hours + turn-end", async () => created.push(agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.hoursTurnEnd)))],
  ["real pack effect: minutes + turn-end", async () => created.push(agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.minutesTurnEnd)))],
  ["real pack effect: encounter + turn-start (pf2e ends it itself)", async () => created.push(agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.encounterTurnStart)))],
  ["rolled rounds on a null-expiry source (withRolledDuration keeps the expiry)", async () => created.push(withRolledDuration(agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.roundsNullExpirySynthetic)), 5))],
  ["bestiary effect, rounds + null expiry", async () => {
    globalThis.game.packs = { get: () => ({ getIndex: async () => [{ _id: "x1", name: "n" }], getDocument: async () => doc({ ...SHAPES.roundsNullExpirySynthetic, name: "n" }) }) };
    await applyBestiaryEffect(combatant, itemOf(), combatant, "n", { flags: agentFlags });
  }],
  ["save outcome grantEffect, rounds + null expiry", async () => {
    await applyOutcomeEffects(ctxFor({ fromUuid: async () => doc(SHAPES.roundsNullExpirySynthetic) }), [{ kind: "grantEffect", name: "n", uuid: "Compendium.x.y" }]);
  }],
  ["pack effect with the system's own 'encounter' unit (pf2e ends it itself)", async () => created.push(agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.encounter)))],
  ["save outcome grantEffect, pack effect in minutes", async () => {
    await applyOutcomeEffects(ctxFor({ fromUuid: async () => doc(SHAPES.minutes) }), [{ kind: "grantEffect", name: SHAPES.minutes.name, uuid: "Compendium.x.y" }]);
  }],
  ["drain-granted pack effect, minutes", async () => {
    globalThis.fromUuid = vi.fn(async () => doc(SHAPES.minutes));
    await grantDrainEffect(combatant, "Compendium.pf2e.bestiary-effects.Item.x");
  }],
];

describe("#2878 combat-scoped effects are removed when the combat ends", () => {
  for (const shape of ["plain", "live"]) {
    for (const [label, build] of COMBAT_SCOPED) {
      it(`${label} [${shape}]`, async () => {
        await build();
        expect(created.length, "the creation function produced an effect").toBeGreaterThan(0);
        const removed = await sweep(shape);
        expect(removed).toHaveLength(created.length);
      });
    }
  }
  it("Extract Bones: the Quickened (1 round) goes, the 1 hour temporary HP stays", async () => {
    await applyNpcExtractBones({ round: 1 }, combatant, { name: "Extract Bones", uuid: "Item.eb", img: "i.svg", getOriginData: () => ({ rollOptions: [] }) }, { params: { tempHp: 50, restrictTo: ["stride"] } });
    expect(created).toHaveLength(2);
    const removed = await sweep("live");
    expect(removed).toEqual(["Quickened (Extract Bones)"]);
  });
});

describe("#2878 persistent effects are NOT removed when the combat ends", () => {
  for (const shape of ["plain", "live"]) {
    for (const [label, build] of PERSISTENT) {
      it(`${label} [${shape}]`, async () => {
        await build();
        expect(created.length).toBeGreaterThan(0);
        expect(await sweep(shape)).toEqual([]);
      });
    }
  }
});

describe("#2878 unlimited effects are already swept by the existing predicate (pinned)", () => {
  it("mount speed, smothering grasp blinded, pack unlimited, pack unlimited + turn-start", async () => {
    created.push(agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.unlimitedTurnStart)), mountSpeedEffectSource({ speeds: { land: 30 } }), smotheringBlindSource({ sourceActor: actor, itemName: "Smothering Grasp" }), agentSelfEffectSource(combatant, itemOf(), doc(SHAPES.unlimited)));
    expect(await sweep("live")).toHaveLength(4);
  });
});
