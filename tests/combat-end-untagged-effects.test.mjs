// #2905: module effects that are NOT agent-tagged (and the NPC ability penalties on targets) with an initiative-based expiry (rounds +
// turn-start / turn-end) never expire without a combat (pf2e 8.7.2 calculateRemainingDuration consults `expiry` only with a combatant; this module
// never advances the clock), so they must go when the encounter ends. Every source below is built by its REAL creator and swept through the REAL
// cleanupAgentSelfEffectsPass. The persistent shapes (minutes / hours / days, rounds + null expiry) and unrelated effects (a PC's own, a GM's, a
// pack-granted one with no module flag) must stay. Plain data and the live shape (an EffectPF2e keeps its data in `_source`; Collection of combatants).
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { installGlobals, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";
import { cleanupAgentSelfEffectsPass } from "../scripts/combat-leaves-3.mjs";
import { cleanupAgentSelfEffects } from "../scripts/combat-leaves-4.mjs";
import { withModuleEndsWithCombat, withEndsWithCombat, endsWithCombatOnly, isCombatScopedDuration } from "../scripts/combat-scoped-effect.mjs";
import { applyRevealingLight, applyIronCommandExtraDamage, agentSelfEffectSource } from "../scripts/combat-leaves.mjs";
import { applyTimedPenalty } from "../scripts/combat-leaves.mjs";
import { createTimedEffectFromRules } from "../scripts/save-outcome-effects.mjs";
import { calledShotEffectSources } from "../scripts/called-shot.mjs";
import { duckAcEffectSource, rangedPenaltyEffectSource } from "../scripts/cover-fire.mjs";
import { buildConsumeSoulEffect } from "../scripts/consume-soul.mjs";
import { buildFeintOffGuardEffect } from "../scripts/feint-off-guard-effect.mjs";
import { buildPsycheEffect } from "../scripts/unleash-psyche.mjs";
import { buildMaelstromFlowEffect } from "../scripts/maelstrom-flow.mjs";
import { breachEffectSource } from "../scripts/npc-spell-weapon-riders.mjs";
import { balladEffectSource, boonEffectSource, validateCastTable } from "../scripts/npc-cast-with-ability.mjs";
import { hazardBuffSource } from "../scripts/hazard-buffs.mjs";
import { buildCrimsonShroudEffect } from "../scripts/npc-timed-self-state.mjs";

const load = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8"));
const SHAPES = load("effect-duration-shapes-real.json");
const CHAMPION = SHAPES.championsExtraDamage; // the real pack effect Iron Command copies: 1 round, turn-end
const doc = (d) => ({ toObject: () => structuredClone(d), uuid: `Compendium.test.${d.name}`, slug: d.name });

class Collection extends Map {
  [Symbol.iterator]() { return this.values(); }
}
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
  combatant = { id: "c1", actor, token: { uuid: "Scene.s.Token.t", document: {} }, initiative: 12, name: "Subject" };
  globalThis.game.packs = { get: () => null };
});

async function sweep(shape, extra = []) {
  const make = shape === "live" ? (i, s) => new LiveEffect(`e${i}`, s) : (i, s) => plain(`e${i}`, s);
  const all = [...created, ...extra];
  actor.itemTypes.effect = all.map((s, i) => make(i, s));
  deleted.length = 0;
  await cleanupAgentSelfEffectsPass({ combatants: new Collection([["c1", combatant]]) });
  return deleted.map((id) => all[Number(id.slice(1))].name);
}

const item = () => ({ name: "Ability", uuid: "Item.i", img: "i.svg", system: { traits: { value: [] } }, getOriginData: () => ({ rollOptions: [] }) });
const gunslinger = () => ({ ...combatant, actor: { uuid: "Actor.gs", id: "gs" }, initiative: 20 });
const rounds = (value, expiry) => ({ value, unit: "rounds", expiry, sustained: false });

// [label, async build() pushing into `created`, names expected removed]
const SCOPED = [
  ["Called Shot (arms) hit: until the end of the Gunslinger's next turn", async () => created.push(...calledShotEffectSources({ part: "arms", gunslinger: gunslinger(), target: combatant, item: item() }))],
  ["Called Shot (legs) hit: the Speed penalty", async () => created.push(...calledShotEffectSources({ part: "legs", gunslinger: gunslinger(), target: combatant, item: item() }))],
  ["Cover Fire ducked: -2 until the end of the target's next turn (already acted)", async () => created.push(rangedPenaltyEffectSource({ targetInitiative: 18, targetActsLaterThisRound: false, worldTime: 60 }))],
  ["Cover Fire ducked (acts later this round, 0 rounds)", async () => created.push(rangedPenaltyEffectSource({ targetInitiative: 8, targetActsLaterThisRound: true, worldTime: 60 }))],
  ["Cover Fire duck AC (deleted after the Strike; safety net)", async () => created.push(duckAcEffectSource({ bonus: 2 }))],
  ["Consume Soul Empower Weapon", async () => created.push(buildConsumeSoulEffect({ mode: "weapon", rune: "wounding", weapon: { id: "w1", name: "Scythe" }, worldTime: 60, initiative: 12 }))],
  ["Consume Soul Empower Spell", async () => created.push(buildConsumeSoulEffect({ mode: "spell", bonus: 2, worldTime: 60, initiative: 12 }))],
  ["Feint off-guard, critical success (until the end of the next turn)", async () => created.push(buildFeintOffGuardEffect({ spec: { on: "target", until: "turnEnd" }, originActor: { uuid: "Actor.o" }, targetActor: { uuid: "Actor.t" }, sourceName: "Feint", level: 3 }))],
  ["Feint off-guard, success (next melee attack or turn end, 0 rounds)", async () => created.push(buildFeintOffGuardEffect({ spec: { on: "target", until: "nextMeleeOrTurnEnd" }, originActor: { uuid: "Actor.o" }, targetActor: { uuid: "Actor.t" }, sourceName: "Feint", level: 3 }))],
  ["Revealing Light (Flash of Grandeur)", async () => {
    globalThis.game.packs = { get: () => ({ getIndex: async () => [{ _id: "dz1", name: "Dazzled" }] }) };
    await applyRevealingLight({ actor: { uuid: "Actor.champ", level: 5 }, token: { uuid: "Token.champ" } }, { actor, token: { uuid: "Token.att" } }, item());
  }],
  ["Iron Command extra damage, the real pack effect (1 round, turn-end)", async () => {
    globalThis.fromUuid = vi.fn(async () => doc(CHAMPION));
    await applyIronCommandExtraDamage({ actor }, { token: { uuid: "Scene.s.Token.enemy" } }, item());
  }],
  ["Iron Command extra damage, hand-built fallback", async () => {
    globalThis.fromUuid = vi.fn(async () => null);
    await applyIronCommandExtraDamage({ actor }, { token: { uuid: "Scene.s.Token.enemy" } }, item());
  }],
  ["Unleash Psyche (2 rounds, turn-start)", async () => created.push(buildPsycheEffect({ psyche: { bonus: 4 } }, item()))],
  ["Breach rider through agentSelfEffectSource (already agent-tagged and flagged)", async () => created.push(agentSelfEffectSource(combatant, item(), { toObject: () => breachEffectSource({ key: "breach", name: "Breach" }, 12, "fire") }))],
  ["Maelstrom Flow that does not destroy (until the end of the turn)", async () => created.push(buildMaelstromFlowEffect({ weapon: { id: "w", name: "Chair" }, rune: "frost", destroy: false, worldTime: 60, initiative: 12 }))],
  ["Telepathic Ballad effect (1 round, turn-start), agent tag stripped (#1249)", async () => created.push(balladEffectSource(agentSelfEffectSource(combatant, item(), doc({ name: "Inspire Courage", type: "effect", system: { duration: { value: -1, unit: "unlimited", expiry: null, sustained: false }, rules: [] }, flags: {} })), { entryKey: "k", key: "o", effectRounds: 1 })) ],
  ["NPC ability penalty on a target, 6 seconds (applyTimedPenalty)", async () => { await applyTimedPenalty(combatant, item(), combatant, { selectors: ["attack-roll"], type: "status", value: -1, durationSeconds: 6 }); }],
  ["NPC ability penalty on a target, 18 seconds = 3 rounds", async () => { await applyTimedPenalty(combatant, item(), combatant, { selectors: ["attack-roll"], type: "status", value: -1, durationSeconds: 18 }); }],
  ["NPC ability effect with default flags (npc-prose createEffect): 12 seconds", async () => { await createTimedEffectFromRules(combatant, item(), combatant, [], 12, { name: "prose" }); }],
];

const KEPT = [
  ["Called Shot critical hit: the 1 minute effect stays, the short one goes", async () => created.push(...calledShotEffectSources({ part: "arms", critical: true, gunslinger: gunslinger(), target: combatant, item: item() })), ["Effect: Called Shot (Arms)"]],
  ["Maelstrom Flow that destroys the weapon after 1 minute (world time)", async () => created.push(buildMaelstromFlowEffect({ weapon: { id: "w", name: "Chair" }, rune: "frost", destroy: true, worldTime: 60, initiative: 12 })), []],
  ["NPC ability penalty, 1 minute (applyTimedPenalty)", async () => { await applyTimedPenalty(combatant, item(), combatant, { selectors: ["attack-roll"], type: "status", value: -1, durationSeconds: 60 }); }, []],
  ["NPC ability penalty, 1 hour", async () => { await applyTimedPenalty(combatant, item(), combatant, { selectors: ["attack-roll"], type: "status", value: -1, durationSeconds: 3600 }); }, []],
  ["Crimson Shroud (1 minute, null expiry)", async () => created.push(buildCrimsonShroudEffect(9)), []],
  ["hazard buff (rounds, null expiry, its own world-time sweep)", async () => created.push(hazardBuffSource({ name: "Buff", type: "effect", system: { rules: [] } }, { worldTime: 60, seconds: 6 })), []],
  ["a rounds + null expiry penalty source (world time)", async () => created.push({ name: "synthetic", type: "effect", system: { duration: rounds(3, null) }, flags: { [MODULE_ID]: { npcAbilityPenalty: true } } }), []],
];

describe("#2905 untagged initiative-based module effects end with the combat", () => {
  for (const shape of ["plain", "live"]) {
    for (const [label, build] of SCOPED) {
      it(`${label} [${shape}]`, async () => {
        await build();
        expect(created.length, "the creator produced an effect").toBeGreaterThan(0);
        expect(await sweep(shape)).toHaveLength(created.length);
      });
    }
  }
});

describe("#2905 persistent module effects stay", () => {
  for (const shape of ["plain", "live"]) {
    for (const [label, build, gone] of KEPT) {
      it(`${label} [${shape}]`, async () => {
        await build();
        expect(created.length).toBeGreaterThan(0);
        expect(await sweep(shape)).toEqual(gone);
      });
    }
  }
});

describe("#2905 unrelated effects are never swept", () => {
  const unrelated = [
    { name: "PC own effect", type: "effect", system: { duration: rounds(1, "turn-start") }, flags: {} },
    { name: "GM effect", type: "effect", system: { duration: rounds(1, "turn-end") }, flags: { core: { sourceId: "x" } } },
    { name: "pack-granted effect", type: "effect", system: { duration: rounds(1, "turn-end") }, flags: { pf2e: { grantedBy: { id: "g" } } }, _stats: { compendiumSource: "Compendium.pf2e.feat-effects.Item.x" } },
    { name: "module effect flagged endsWithCombat false", type: "effect", system: { duration: rounds(1, "turn-end") }, flags: { [MODULE_ID]: { endsWithCombat: false, calledShot: {} } } },
    { name: "module effect without the flag (older save)", type: "effect", system: { duration: rounds(1, "turn-end") }, flags: { [MODULE_ID]: { feintOffGuard: true } } },
  ];
  for (const shape of ["plain", "live"]) {
    it(`a PC's own, a GM's, a pack-granted and unflagged module effects stay beside swept ones [${shape}]`, async () => {
      created.push(rangedPenaltyEffectSource({ targetInitiative: 18, targetActsLaterThisRound: false }));
      const removed = await sweep(shape, unrelated);
      expect(removed).toEqual(["Effect: Cover Fire (ducked)"]);
    });
  }
  it("a flagged effect on a combatant with no actor does not throw", async () => {
    await expect(cleanupAgentSelfEffectsPass({ combatants: new Collection([["c9", { id: "c9", actor: null }]]) })).resolves.toBeUndefined();
  });
});

describe("#2905 the caller path and the pure helpers", () => {
  it("the combat-end caller (cleanupAgentSelfEffects) removes an untagged flagged effect and leaves the persistent one", async () => {
    created.push(...calledShotEffectSources({ part: "head", critical: true, gunslinger: gunslinger(), target: combatant, item: item() }));
    actor.itemTypes.effect = created.map((s, i) => new LiveEffect(`e${i}`, s));
    await cleanupAgentSelfEffects({ combatants: new Collection([["c1", combatant]]) });
    expect(deleted.map((id) => created[Number(id.slice(1))].name)).toEqual(["Effect: Called Shot (Head)"]);
  });
  it("withModuleEndsWithCombat flags a combat-scoped duration, keeps existing flags and returns a persistent source unchanged", () => {
    const scoped = { system: { duration: rounds(1, "turn-end") }, flags: { [MODULE_ID]: { keep: 1 } } };
    expect(withModuleEndsWithCombat(scoped).flags[MODULE_ID]).toEqual({ keep: 1, endsWithCombat: true });
    expect(scoped.flags[MODULE_ID]).toEqual({ keep: 1 });
    for (const duration of [rounds(1, null), rounds(1, "round-end"), { value: 1, unit: "minutes", expiry: "turn-start", sustained: false }, { value: -1, unit: "unlimited", expiry: null, sustained: false }, { value: 1, unit: "rounds", expiry: "turn-start", sustained: true }]) {
      const source = { system: { duration }, flags: {} };
      expect(withModuleEndsWithCombat(source)).toBe(source);
    }
    expect(withModuleEndsWithCombat({ system: { duration: rounds(2, "turn-start") } }).flags[MODULE_ID].endsWithCombat).toBe(true);
    expect(isCombatScopedDuration(rounds(0, "turn-end"))).toBe(true);
  });
  it("withEndsWithCombat is still agent-tag only; endsWithCombatOnly never claims an agent-tagged or unflagged effect", () => {
    const untagged = { system: { duration: rounds(1, "turn-end") }, flags: { [MODULE_ID]: { calledShot: {} } } };
    expect(withEndsWithCombat(untagged)).toBe(untagged);
    expect(endsWithCombatOnly({ flags: { [MODULE_ID]: { endsWithCombat: true } } })).toBe(true);
    expect(endsWithCombatOnly({ flags: { [MODULE_ID]: { endsWithCombat: true, agentSelfEffect: true } } })).toBe(false);
    expect(endsWithCombatOnly({ flags: { [MODULE_ID]: { agentSelfEffect: true } } })).toBe(false);
    expect(endsWithCombatOnly({ flags: { other: { endsWithCombat: true } } })).toBe(false);
    expect(endsWithCombatOnly({})).toBe(false);
  });
  it("an agent-tagged effect flagged endsWithCombat is still swept by the tagged branch (unchanged)", async () => {
    const tagged = agentSelfEffectSource(combatant, item(), doc(SHAPES.roundsTurnStart));
    expect(tagged.flags[MODULE_ID]).toMatchObject({ agentSelfEffect: true, endsWithCombat: true });
    expect(await sweep("live")).toEqual([]);
    created.push(tagged);
    expect(await sweep("live")).toHaveLength(1);
  });
});

describe("#2905 / #1249 the 1 minute mask boon survives the sweep, the 1 round Ballad does not", () => {
  const TABLE = validateCastTable(load("../../data/npc-cast-with-ability.json")).entries;
  const mask = TABLE.find((e) => e.kind === "donMask");
  const ballad = TABLE.find((e) => e.kind === "ballad");
  for (const shape of ["plain", "live"]) {
    it(`Don Mask boon (real creator, 1 minute) stays, Ballad effect (real creator, 1 round) goes [${shape}]`, async () => {
      const option = { ...mask.options[0], entryKey: mask.key };
      const boon = boonEffectSource(option, mask.boonSeconds);
      expect(boon.system.duration).toMatchObject({ unit: "minutes" });
      const inspire = agentSelfEffectSource(combatant, item(), doc({ name: "Inspire Courage", type: "effect", system: { duration: { value: -1, unit: "unlimited", expiry: null, sustained: false }, rules: [] }, flags: {} }));
      const song = balladEffectSource(inspire, { entryKey: ballad.key, key: ballad.options[0].key, effectRounds: ballad.options[0].effectRounds });
      expect(song.system.duration).toMatchObject({ value: 1, unit: "rounds", expiry: "turn-start" });
      expect(song.flags[MODULE_ID].agentSelfEffect).toBeUndefined();
      expect(boon.flags[MODULE_ID].agentSelfEffect).toBeUndefined();
      created.push(boon, song);
      expect(await sweep(shape)).toEqual([song.name]);
    });
  }
});
