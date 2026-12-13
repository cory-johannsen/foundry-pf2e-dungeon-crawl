import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { setTriggerTable, validateTriggerTable } from "../scripts/npc-trigger-abilities.mjs";
import { REACTION_DEFS, reactionItemsFor } from "../scripts/npc-reactions.mjs";
import { collectOwnEventOptions } from "../scripts/npc-own-event.mjs";
import { emitTurnStart } from "../scripts/turn-start-feat-trigger.mjs";
import { setOwnEventDeps, resolveReactions } from "../scripts/dungeon-combat.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { MODULE_ID, packKineticFeat, packFeatEffect, liveFeat, liveEffect, makeKineticist, makeModuleCombat, sluggify } from "./helpers/kineticist-turn-start-fixture.mjs";

// #2166 Task 2: Imperious Aura (kineticist 16, free, Trigger "Your turn begins": "Use a stance impulse that affects your
// kinetic aura"). Real pack items; the offer, the decision and the executor are driven through the real turn-start path.
const data = checkPf2eDataDir();
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const raw = JSON.parse(read("data/npc-trigger-abilities.json"));
const { entries: table } = validateTriggerTable(raw);
const entry = table.find((e) => e.key === "imperious-aura|kineticist");

describe("the reviewed entry and registry row (#2166)", () => {
  it("has the pinned entry with a stance list, and the schema and validator accept it", () => {
    expect(entry).toMatchObject({ name: "Imperious Aura", descriptionHash: "1010913269a558", trigger: "turnStart" });
    expect(entry.stances.length).toBeGreaterThan(10);
    expect(entry.stances).toContain("air-shroud");
    const validate = new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(read("data/schema/npc-trigger-abilities.schema.json")));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(validateTriggerTable(raw).problems).toEqual([]);
  });
  it("the validator rejects a malformed stances field and the schema agrees", () => {
    for (const stances of ["air-shroud", [], [1], ["Air Shroud"]]) {
      const bad = { version: 1, entries: [{ ...entry, stances }] };
      expect(validateTriggerTable(bad).entries, JSON.stringify(stances)).toEqual([]);
      const validate = new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(read("data/schema/npc-trigger-abilities.schema.json")));
      expect(validate(bad), JSON.stringify(stances)).toBe(false);
    }
  });
  it("has the registry row imperious-aura: a free turnStart decision over the free feat item", () => {
    const def = REACTION_DEFS.find((d) => d.id === "imperious-aura");
    expect(def).toMatchObject({ label: "Imperious Aura", triggers: ["turnStart"], kind: "turnStartStance", free: true, decision: true, featItem: true });
    expect(def.match.test("Imperious Aura")).toBe(true);
  });
});

describe.skipIf(!data.ok)("Imperious Aura with the real pack items (#2166)", () => {
  const pack = (slug) => packKineticFeat(data.packsDir, slug);
  const auraJson = data.ok ? pack("imperious-aura") : null;
  const feat = (slug, actorId = "kin") => liveFeat(pack(slug), actorId);

  beforeEach(() => {
    installGlobals();
    setTriggerTable(table);
  });
  afterEach(() => {
    setTriggerTable(null);
    setOwnEventDeps(null);
  });

  // emitTurnStart precomputes which stances the normal self-effect gates allow (the vocabulary is async) and passes their ids in ctx.
  const runnableIds = (kin) => kin.actor.itemTypes.feat.filter((f) => f.slug !== "imperious-aura").map((f) => f.id);
  const offer = (kin, ids = runnableIds(kin), combat = makeModuleCombat(kin.combatant)) => collectOwnEventOptions(combat, kin.combatant, "turnStart", { runnableStanceIds: ids });

  describe("the offer (collectOwnEventOptions)", () => {
    it("pins the real item text to the entry", () => {
      expect(descriptionHash(auraJson.system.description.value)).toBe(entry.descriptionHash);
      expect(auraJson.system.actionType.value).toBe("free");
    });
    it("aura up, two qualifying stances: one option per stance, keyed by the stance slug", () => {
      const kin = makeKineticist({ feats: [feat("imperious-aura"), feat("air-shroud"), feat("geologic-attunement")] });
      expect(reactionItemsFor(kin.actor).map((r) => r.def.id)).toEqual(["imperious-aura"]);
      const options = offer(kin);
      expect(options.map((o) => o.optionKey).sort()).toEqual(["air-shroud", "geologic-attunement"]);
      expect(options[0].def.id).toBe("imperious-aura");
      expect(options[0].ctx).toMatchObject({ trigger: "turnStart", entry });
      expect(options.map((o) => o.ctx.summary).sort()).toEqual(["Use Air Shroud (Imperious Aura)", "Use Geologic Attunement (Imperious Aura)"]);
    });
    it("works for a compendium-shaped item too (no derived slug: the name gives it)", () => {
      const air = pack("air-shroud");
      expect(air.slug).toBeUndefined();
      const bare = { ...structuredClone(air), id: air._id, type: "feat", uuid: `Actor.kin.Item.${air._id}` };
      const kin = makeKineticist({ feats: [feat("imperious-aura"), bare] });
      expect(offer(kin).map((o) => o.optionKey)).toEqual(["air-shroud"]);
    });
    it("only stances the normal self-effect gates allow are offered (ctx.runnableStanceIds); none given is fail-closed", () => {
      const kin = makeKineticist({ feats: [feat("imperious-aura"), feat("air-shroud"), feat("geologic-attunement")] });
      const [air, geo] = kin.actor.itemTypes.feat.slice(1);
      expect(offer(kin, [geo.id]).map((o) => o.optionKey)).toEqual(["geologic-attunement"]);
      expect(offer(kin, [])).toEqual([]);
      expect(collectOwnEventOptions(makeModuleCombat(kin.combatant), kin.combatant, "turnStart", {})).toEqual([]);
      expect(air.id).not.toBe(geo.id);
    });
    it("aura down: nothing is offered, and 'not offered' is what the log would say (no options)", () => {
      const kin = makeKineticist({ aura: false, feats: [feat("imperious-aura"), feat("air-shroud")] });
      expect(offer(kin)).toEqual([]);
    });
    it("the aura roll option alone also counts as the aura being up", () => {
      const kin = makeKineticist({ aura: false, feats: [feat("imperious-aura"), feat("air-shroud")] });
      kin.actor.rollOptions.all["self:effect:kinetic-aura"] = true;
      expect(offer(kin)).toHaveLength(1);
    });
    it("no stance feat: nothing", () => {
      expect(offer(makeKineticist({ feats: [feat("imperious-aura")] }))).toEqual([]);
    });
    it("a stance impulse the review left out (Drowning Mist, Assume Earth's Mantle) is not offered", () => {
      const kin = makeKineticist({ feats: [feat("imperious-aura"), feat("drowning-mist"), feat("assume-earths-mantle")] });
      expect(offer(kin)).toEqual([]);
    });
    it("a listed stance without a selfEffect is not offered (nothing to run)", () => {
      const air = feat("air-shroud");
      air.system.selfEffect = null;
      expect(offer(makeKineticist({ feats: [feat("imperious-aura"), air] }))).toEqual([]);
    });
    it("the stance already active is not offered (an effect made from that feat, or from its compendium effect)", () => {
      const air = feat("air-shroud");
      const byOrigin = liveEffect({ id: "e1", name: "Stance: Air Shroud", traits: ["stance"], originItem: air.uuid });
      const bySource = liveEffect({ id: "e2", name: "Stance: Air Shroud", traits: ["stance"], compendiumSource: air.system.selfEffect.uuid });
      for (const effect of [byOrigin, bySource]) {
        const kin = makeKineticist({ feats: [feat("imperious-aura"), air, feat("geologic-attunement")], effects: [effect] });
        expect(offer(kin).map((o) => o.optionKey), effect.id).toEqual(["geologic-attunement"]);
      }
    });
    it("a changed Imperious Aura text offers nothing", () => {
      const changed = feat("imperious-aura");
      changed.system.description.value = changed.system.description.value.replace("Use a stance impulse", "Use any impulse");
      expect(offer(makeKineticist({ feats: [changed, feat("air-shroud")] }))).toEqual([]);
    });
    it("a defeated or non-agent reactor never fires through emitOwnEvent", async () => {
      const kin = makeKineticist({ agent: false, feats: [feat("imperious-aura"), feat("air-shroud")] });
      const resolve = vi.fn(async () => []);
      setOwnEventDeps({ loadTriggerTable: async () => {}, resolveReactions: resolve });
      await emitTurnStart(makeModuleCombat(kin.combatant));
      expect(resolve).not.toHaveBeenCalled();
    });
  });

  describe("the real turn-start path: emitTurnStart -> decision -> executor", () => {
    const effectJson = (slug) => packFeatEffect(data.packsDir, slug);
    const effectDoc = (json) => ({ ...structuredClone(json), slug: sluggify(json.name), uuid: `Compendium.pf2e.feat-effects.Item.${json.name}`, toObject: () => structuredClone(json) });

    /** Drives emitTurnStart on a combat whose decision picks `pick` (an optionKey, or "decline"). */
    async function run({ pick, kin, combat = makeModuleCombat(kin.combatant), before = null }) {
      const asked = [];
      globalThis.fromUuid = vi.fn(async (uuid) => {
        const name = /Item\.(Stance: .+)$/.exec(uuid)?.[1];
        return name ? effectDoc(effectJson(sluggify(name))) : null;
      });
      setOwnEventDeps({
        loadTriggerTable: async () => {},
        resolveReactions: (c, event, execute) =>
          resolveReactions(c, event, async (chosen, decision) => { await before?.(); return execute(chosen, decision); }, {
            requestDecisionFor: () => async ({ candidates }) => {
              asked.push(candidates.map((x) => x.id));
              return { candidateId: pick === "decline" ? "decline" : `reaction:imperious-aura:${kin.combatant.id}:${pick}` };
            },
          }),
      });
      await emitTurnStart(combat);
      return { combat, asked };
    }
    const withMessage = (slug) => {
      const f = feat(slug);
      f.toMessage = vi.fn(async () => {});
      return f;
    };
    // ghosts-in-the-storm and geologic-attunement have effects with rule elements; air-shroud's effect has none (the normal self-effect gates refuse it)
    const stanceKin = (extra = {}) => makeKineticist({ feats: [feat("imperious-aura"), withMessage("ghosts-in-the-storm"), withMessage("geologic-attunement"), withMessage("air-shroud")], ...extra });

    it("asks the decision once with one candidate per runnable stance (a rule-less stance effect is not offered), then enters the chosen stance as a free action", async () => {
      const kin = stanceKin();
      const { combat, asked } = await run({ pick: "ghosts-in-the-storm", kin });
      expect(asked).toHaveLength(1);
      expect(asked[0]).toEqual([`reaction:imperious-aura:cb-kin:ghosts-in-the-storm`, `reaction:imperious-aura:cb-kin:geologic-attunement`, "decline"]);
      expect(kin.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
      const [type, [source]] = kin.actor.createEmbeddedDocuments.mock.calls[0];
      expect(type).toBe("Item");
      expect(source.name).toBe("Stance: Ghosts in the Storm");
      expect(source.system.context.origin.item).toBe(kin.actor.itemTypes.feat.find((f) => f.slug === "ghosts-in-the-storm").uuid);
      // spends no action: the turn state exists only to carry "a stance action was used", with every action still unspent
      const turn = combat.getFlag(MODULE_ID, "agentTurnState");
      expect(turn).toMatchObject({ stanceUsed: true, actionsRemaining: 3 });
    });
    it("replaces the stance the creature was in (entering a stance ends the one you were in)", async () => {
      const prior = liveEffect({ id: "prior", name: "Stance: Geologic Attunement", traits: ["stance"] });
      const kin = stanceKin({ effects: [prior] });
      await run({ pick: "ghosts-in-the-storm", kin });
      expect(kin.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
      expect(kin.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["prior"]);
    });
    it("a declined offer enters nothing and leaves the turn state alone", async () => {
      const kin = stanceKin();
      const { combat } = await run({ pick: "decline", kin });
      expect(kin.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(combat.getFlag(MODULE_ID, "agentTurnState")).toBeUndefined();
    });
    it("fires once per turn start: a second emit for the same stamp asks nothing", async () => {
      const kin = stanceKin();
      const combat = makeModuleCombat(kin.combatant);
      const first = await run({ pick: "ghosts-in-the-storm", kin, combat });
      const second = await run({ pick: "ghosts-in-the-storm", kin, combat });
      expect(first.asked).toHaveLength(1);
      expect(second.asked).toHaveLength(0);
      expect(kin.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    });
    it("aura down: the decision is never asked", async () => {
      const kin = stanceKin({ aura: false });
      const { asked } = await run({ pick: "ghosts-in-the-storm", kin });
      expect(asked).toEqual([]);
      expect(kin.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    });
    it("only a rule-less stance available: nothing is offered (the normal self-effect gates refuse a stance whose effect has no rules)", async () => {
      const kin = makeKineticist({ feats: [feat("imperious-aura"), withMessage("air-shroud")] });
      const { asked } = await run({ pick: "air-shroud", kin });
      expect(asked).toEqual([]);
      expect(kin.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    });
    it("a stance already entered is not offered again", async () => {
      const ghosts = withMessage("ghosts-in-the-storm");
      const active = liveEffect({ id: "act", name: "Stance: Ghosts in the Storm", traits: ["stance"], originItem: ghosts.uuid });
      const kin = makeKineticist({ feats: [feat("imperious-aura"), ghosts, withMessage("geologic-attunement")], effects: [active] });
      const { asked } = await run({ pick: "geologic-attunement", kin });
      expect(asked[0]).toEqual([`reaction:imperious-aura:cb-kin:geologic-attunement`, "decline"]);
    });
    it("re-checks at execution: an aura that dropped between the offer and the run enters no stance", async () => {
      const kin = stanceKin();
      await run({ pick: "ghosts-in-the-storm", kin, before: () => { kin.actor.itemTypes.effect.splice(0, kin.actor.itemTypes.effect.length); kin.actor.items.delete("aura1"); } });
      expect(kin.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    });
    it("re-checks at execution with the normal self-effect gates: a stance whose own frequency ran out in between enters nothing", async () => {
      const kin = stanceKin();
      const ghosts = kin.actor.itemTypes.feat.find((f) => f.slug === "ghosts-in-the-storm");
      await run({ pick: "ghosts-in-the-storm", kin, before: () => { ghosts.system.frequency = { value: 0, max: 1, per: "day" }; } });
      expect(kin.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    });
    it("re-checks at execution: a stance that is no longer runnable (its effect cannot be resolved) enters nothing and spends no action", async () => {
      const kin = stanceKin();
      const { combat } = await run({ pick: "ghosts-in-the-storm", kin, before: () => { globalThis.fromUuid = vi.fn(async () => null); } });
      expect(kin.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(combat.getFlag(MODULE_ID, "agentTurnState")).toBeUndefined();
    });
  });
});
