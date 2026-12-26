// #1949: shared fixtures for the ally reaction grants (I Am the Law!, Bark Orders). The user's item is the REAL pf2e 8.7.2 one
// (tests/fixtures/npc-ally-reaction-grants-slice.json); the allies and foes are hand-built stand-ins carrying the LIVE shapes:
//   - `combat.flags[MODULE_ID].reactionUsed` is `{ [combatantId]: round }` (a number), read through getReactionUsed(combat, id, round);
//   - a combatant's `getFlag(MODULE_ID, "agentControlled")` is `true` (a boolean) for a module-controlled creature, undefined for a player's;
//   - `actor.conditions` is a Collection of condition items (iterates its values) live, an Array of { slug } in the older fixtures;
//   - `combat.combatants` is a Collection live; an item's `slug` is null in the pack and set on a prepared item; `system.traits.value` is an Array;
//   - the detection flag is `{ [sneakerId]: { [hostileId]: state } }`, absent for an NPC user and NPC allies.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { installGlobals, makeCombatant, makeCombat, turnState, MODULE_ID, G } from "./feat-execution-fixture.mjs";
import { meleeStrike, Collection } from "./word-of-advice-fixture.mjs";
import { attackRoll, damageRoll } from "./paired-shots-fixture.mjs";
import { combatantAllies, actorHasCondition, actionItemSlug } from "../../scripts/combat-primitives.mjs";
import { featGatingTraits, pf2eDistanceFeet, getReactionUsed, markReactionUsed, actorIsSilenced } from "../../scripts/combat-leaves.mjs";
import { inStrikeReach } from "../../scripts/combat-leaves-2.mjs";
import { detectableOpponents, npcStrikeActions } from "../../scripts/combat-leaves-3.mjs";
import { hearsAndUnderstands } from "../../scripts/hear-and-understand.mjs";

export { turnState, MODULE_ID, G, pf2eDistanceFeet, Collection };

// #3735: Laruhao's Dance, Puppets, Dance! and the Dancing Night Parade's own abilities are the REAL pack items (not in the slice).
import { checkPf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
const BOOK3 = "fists-of-the-ruby-phoenix-bestiary/book-3-king-of-the-mountain";
export function packActor(file) {
  const check = checkPf2eDataDir();
  if (!check.ok) throw new Error(check.reason);
  return JSON.parse(readFileSync(`${check.packsDir}/${BOOK3}/${file}.json`, "utf8"));
}
export const packItem = (file, name) => structuredClone(packActor(file).items.find((i) => i.name === name));

/** #3735: the REAL pack languages: Laruhao speaks Senzar and Tien, the Dancing Night Parade (a troop) understands none. The "dance" board defaults to them; sharing is explicit (`languages`). */
export const LARUHAO_LANGUAGES = ["senzar", "tien"];
export const SLICE = JSON.parse(readFileSync(new URL("../fixtures/npc-ally-reaction-grants-slice.json", import.meta.url), "utf8"));
/** The three reviewed texts by short name: the pinned hash, the user's level, its action count and its name. */
export const TEXTS = {
  law: { name: "I Am the Law!", hash: "0d36ecd040b7a3", level: 15, actions: 2, actor: "Grand Inquisitor" },
  laslunn: { name: "Bark Orders", hash: "1477c74ff9c69a", level: 13, actions: 1, actor: "Laslunn" },
  kholo: { name: "Bark Orders", hash: "171eadf1ecc6e6", level: 4, actions: 1, actor: "Kholo Sergeant" },
  dance: { name: "Dance, Puppets, Dance!", hash: "02b4e988af6001", level: 19, actions: 2, actor: "Laruhao" },
};
/** #1949: Artificer's Command (Ulistul) is in the single-ally table; its real item is in that table's slice. */
const SINGLE_SLICE = JSON.parse(readFileSync(new URL("../fixtures/npc-ally-single-slice.json", import.meta.url), "utf8"));
export const ARTIFICER = { name: "Artificer's Command", hash: "063ef904640999", level: 11, actions: null, actor: "Ulistul" };
const fixtureOf = (which) => which === "dance" ? { item: packItem("laruhao", "Dance, Puppets, Dance!"), descriptionHash: TEXTS.dance.hash } : fixtureOf0(which);
const fixtureOf0 = (which) => (which === "artificer" ? SINGLE_SLICE : SLICE).entries.find((f) => f.descriptionHash === (which === "artificer" ? ARTIFICER : TEXTS[which]).hash);
const TEXT_OF = (which) => (which === "artificer" ? ARTIFICER : TEXTS[which]);

/** The real item as the module reads it: pack shape with an id, or the live (prepared) shape with a slug and a traits Set. */
export function grantItem(which, { live = false, id = "g1" } = {}) {
  const item = { ...structuredClone(fixtureOf(which).item), id, uuid: `Actor.user.Item.${id}`, slug: null };
  if (live) {
    item.slug = { "Bark Orders": "bark-orders", "I Am the Law!": "i-am-the-law", "Artificer's Command": "artificers-command", "Dance, Puppets, Dance!": "dance-puppets-dance" }[TEXT_OF(which).name];
    item.traits = new Set(item.system.traits.value);
  }
  return item;
}

/**
 * The board: the user (agent, level of the real creature) at gx 0 gy 1, allies and foes at the given columns, row `gy` 1.
 *   allies: { id, gx, gy?, agent = true, level = 5, strikes = ["longsword"], mod = 10, reach = null, speed = 30, conditions = [], defeated = false,
 *             languages = ["common"], noActor = false, rangedOnly = false, noRoom = false }
 *   foes:   { id, gx, gy?, hp = 100 }
 * `spent`: ally ids whose reaction is already spent this round (the live `reactionUsed` record). `detection`: the combat's detection matrix.
 */
export function grantSetup({
  which = "law", live = false, actions = 3, allies = [{ id: "ally", gx: 3 }], foes = [{ id: "foe", gx: 4 }], spent = [], userLanguages = which === "dance" ? LARUHAO_LANGUAGES : ["common"], userConditions = [],
  picks = [], detection = undefined, outcomes = ["success"],
} = {}) {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  const item = grantItem(which, { live });
  const user = makeCombatant({ id: "user", gx: 0, gy: 1, disposition: -1, action: [item] });
  user.name = TEXT_OF(which).actor;
  user.initiative = 20;
  user.actor.name = TEXT_OF(which).actor;
  user.actor.items = [item];
  user.actor.system.details = { level: { value: TEXT_OF(which).level }, languages: { value: userLanguages } };
  user.actor.conditions = userConditions.map((slug) => ({ slug }));

  const strikesBySlug = {};
  const rolled = [];
  // the system's Modifier class, as the module builds a status modifier with it
  globalThis.game.pf2e = { Modifier: class { constructor(o) { Object.assign(this, o); } } };
  const mkAlly = (a) => {
    const strikes = (a.strikes ?? ["longsword"]).map((slug) => {
      const st = meleeStrike(slug, { reach: a.reach ?? null });
      st.totalModifier = a.mod ?? 10;
      // the REAL Strike path (rollAndApplyStrikeAtVariant) calls variant.roll and reads the outcome from the chat message it creates
      st.variants.forEach((variant, v) => {
        variant.roll = vi.fn(async (args) => {
          const n = rolled.length;
          rolled.push({ allyId: a.id, slug, variant: v, args });
          globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes[Math.min(n, outcomes.length - 1)] } } }, rolls: [attackRoll()] });
        });
      });
      st.damage = vi.fn(async () => damageRoll([{ type: "slashing", total: 8 }], { live: true }));
      st.critical = vi.fn(async () => damageRoll([{ type: "slashing", total: 16 }], { live: true }));
      if (a.rangedOnly) st.item.system.range = { increment: 30 };
      (strikesBySlug[a.id] ??= []).push(st);
      return st;
    });
    const c = makeCombatant({ id: a.id, gx: a.gx, gy: a.gy ?? 1, disposition: -1, actions: strikes, speed: a.speed ?? 30 });
    c.name = a.name ?? a.id;
    c.initiative = 10;
    c.actor.name = c.name;
    c.actor.system.details = { level: { value: a.level ?? 5 }, languages: { value: a.languages ?? (which === "dance" ? [] : ["common"]) } };
    c.actor.system.traits = { ...c.actor.system.traits, value: a.traits ?? ["humanoid"] };
    c.actor.traits = new Set(a.traits ?? ["humanoid"]);
    c.actor.itemTypes.effect = c.actor.itemTypes.effect ?? [];
    c.actor.system.attributes.hp = { value: 30, max: 30, temp: 0 };
    const flags = { agentControlled: a.agent !== false };
    c.getFlag = (_m, key) => flags[key];
    c.isDefeated = !!a.defeated;
    const conditions = (a.conditions ?? []).map((slug) => ({ slug }));
    c.actor.conditions = live ? new Collection(conditions.map((x, i) => ({ ...x, id: `cond${i}` }))) : conditions;
    if (a.speed === 0) c.actor.system.movement.speeds = {};
    if (a.items) { // #3735: the troop's own abilities (real pack items), as the live actor lists them
      c.actor.items = a.items;
      c.actor.itemTypes.action = a.items;
    }
    if (a.noActor) c.actor = null;
    c.noRoom = !!a.noRoom;
    return c;
  };
  const allyCombatants = allies.map(mkAlly);
  const foeCombatants = foes.map((f) => {
    const c = makeCombatant({ id: f.id, gx: f.gx, gy: f.gy ?? 1, disposition: 1, type: "character" });
    c.initiative = 5;
    c.name = f.id;
    c.actor.name = f.id;
    c.actor.system.attributes.hp = { value: f.hp ?? 100, max: f.hp ?? 100, temp: 0 };
    c.toggleDefeated = vi.fn(async function () { this.isDefeated = true; });
    c.actor.attributes = { hp: { value: f.hp ?? 100, temp: 0 }, resistances: [], immunities: [] };
    c.actor.applied = [];
    c.actor.applyDamage = vi.fn(async (args) => {
      const instances = (args.damage.instances ?? []).map((i) => ({ type: i.type, total: i.total }));
      c.actor.applied.push({ instances, outcome: args.outcome ?? null });
      c.actor.system.attributes.hp.value -= instances.reduce((sum, i) => sum + i.total, 0);
    });
    return c;
  });
  const combat = makeCombat(user, [...allyCombatants, ...foeCombatants], { picks, actionsRemaining: actions, width: 30 });
  const flagStore = {
    reactionUsed: Object.fromEntries(spent.map((id) => [id, 1])),
    agentTurnState: turnState(combat),
    dungeonSlot: "slot-1",
    ...(detection !== undefined ? { detection } : {}),
  };
  const flagWrites = [];
  combat.getFlag = (_m, key) => flagStore[key];
  combat.setFlag = async (_m, key, value) => { flagWrites.push(key); flagStore[key] = value; };
  const everyone = [user, ...allyCombatants, ...foeCombatants];
  combat.turns = everyone;
  combat.combatants = live ? new Collection(everyone) : everyone;
  return { combat, user, item, allies: allyCombatants, foes: foeCombatants, strikes: strikesBySlug, rolled, flagWrites, reactionUsed: () => combat.getFlag(MODULE_ID, "reactionUsed") };
}

/** The injected collaborators: the REAL leaf readers; the Step and the Strike series are scripted fakes unless overridden. */
export function realGrantCore(overrides = {}) {
  const calls = { steps: [], series: [], marks: [], order: [] };
  const core = {
    combatantAllies, actorHasCondition, actorIsSilenced, actionItemSlug, featGatingTraits, pf2eDistanceFeet, inStrikeReach, detectableOpponents, npcStrikeActions,
    hearsAndUnderstands, getReactionUsed,
    markReactionUsed: vi.fn(async (combat, id, round, sound) => { calls.marks.push(id); calls.order.push(`mark:${id}`); return markReactionUsed(combat, id, round, sound); }),
    statusModifier: vi.fn((slug, label, value) => ({ slug, label, modifier: value, type: "status" })),
    // the Step: one square toward the foe; `noRoom` allies cannot move (the walk is empty), exactly as the real stride returns "moved" with no steps
    strideByPosture: vi.fn(async (_combat, mover, posture, foe, opts) => {
      calls.steps.push({ moverId: mover.id, posture, foeId: foe.id, opts });
      calls.order.push(`step:${mover.id}`);
      if (overrides.stepStatus === "throw") throw new Error("step blew up");
      if (overrides.stepStatus && overrides.stepStatus !== "moved") return overrides.stepStatus;
      if (mover.noRoom) return "moved";
      mover.token.x += foe.token.x > mover.token.x ? G : -G;
      return "moved";
    }),
    npcStrikeSeries: vi.fn(async (_combat, mover, foe, slug, variants, extras) => {
      calls.series.push({ moverId: mover.id, foeId: foe.id, slug, variants: [...variants], extras });
      calls.order.push(`strike:${mover.id}`);
      if (overrides.outcome === "throw") throw new Error("strike blew up");
      return variants.map(() => overrides.outcome ?? "success");
    }),
    ...overrides.core,
  };
  return { core, calls };
}
