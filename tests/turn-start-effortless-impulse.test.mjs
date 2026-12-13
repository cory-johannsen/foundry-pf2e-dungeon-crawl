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
import { MODULE_ID, packKineticFeat, liveFeat, makeKineticist, makeModuleCombat, makeFoe, sustainRecord } from "./helpers/kineticist-turn-start-fixture.mjs";

// #2166 Task 3: Effortless Impulse (kineticist 12, free, Trigger "Your turn begins": "You immediately Sustain one of your
// active impulses that can be sustained"). Real pack item; the offer, the decision and the Sustain are driven through the
// real turn-start path. Known gap (recorded in the plan): the module's `sustaining` records hold only #1102's NPC save
// abilities, so a kineticist has nothing to sustain until impulse uses are recorded.
const data = checkPf2eDataDir();
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const raw = JSON.parse(read("data/npc-trigger-abilities.json"));
const { entries: table } = validateTriggerTable(raw);
const entry = table.find((e) => e.key === "effortless-impulse|kineticist");

describe("the reviewed entry and registry row (#2166)", () => {
  it("has the pinned entry, and the schema and validator accept the table", () => {
    expect(entry).toMatchObject({ name: "Effortless Impulse", descriptionHash: "1ac4d41058d7cc", trigger: "turnStart" });
    const validate = new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(read("data/schema/npc-trigger-abilities.schema.json")));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
    expect(validateTriggerTable(raw).problems).toEqual([]);
  });
  it("has the registry row effortless-impulse: a free turnStart decision over the free feat item", () => {
    const def = REACTION_DEFS.find((d) => d.id === "effortless-impulse");
    expect(def).toMatchObject({ label: "Effortless Impulse", triggers: ["turnStart"], kind: "turnStartSustain", free: true, decision: true, featItem: true });
    expect(def.match.test("Effortless Impulse")).toBe(true);
  });
});

describe.skipIf(!data.ok)("Effortless Impulse with the real pack item (#2166)", () => {
  const pack = () => packKineticFeat(data.packsDir, "effortless-impulse");
  const feat = () => liveFeat(pack());

  beforeEach(() => {
    installGlobals();
    setTriggerTable(table);
  });
  afterEach(() => {
    setTriggerTable(null);
    setOwnEventDeps(null);
  });

  /** A kineticist and a foe in one module combat; `sustaining` seeds the actor's flag (an Object map keyed by ability slug). */
  function arena({ sustaining, item = feat(), agent = true } = {}) {
    const kin = makeKineticist({ feats: [item], actorFlags: sustaining ? { sustaining } : {}, agent });
    const foe = makeFoe();
    const combat = makeModuleCombat(kin.combatant, [foe]);
    return { kin, foe, combat };
  }
  const offer = ({ kin, combat }) => collectOwnEventOptions(combat, kin.combatant, "turnStart", {});

  describe("the offer (collectOwnEventOptions)", () => {
    it("pins the real item text to the entry", () => {
      expect(descriptionHash(pack().system.description.value)).toBe(entry.descriptionHash);
      expect(pack().system.actionType.value).toBe("free");
    });
    it("one live record: one option keyed by the ability slug", () => {
      const a = arena({ sustaining: { "soul-scream": sustainRecord() } });
      expect(reactionItemsFor(a.kin.actor).map((r) => r.def.id)).toEqual(["effortless-impulse"]);
      const options = offer(a);
      expect(options.map((o) => o.optionKey)).toEqual(["soul-scream"]);
      expect(options[0].def.id).toBe("effortless-impulse");
      expect(options[0].ctx).toMatchObject({ trigger: "turnStart", entry });
      expect(options[0].ctx.summary).toBe("Sustain: Soul Scream (Effortless Impulse)");
    });
    it("two records: two options", () => {
      const a = arena({ sustaining: { "soul-scream": sustainRecord(), "haunting-melody": sustainRecord({ abilitySlug: "haunting-melody", abilityName: "Haunting Melody", maxRounds: null }) } });
      expect(offer(a).map((o) => o.optionKey).sort()).toEqual(["haunting-melody", "soul-scream"]);
    });
    it("no record (a kineticist today), a record at its cap, a record whose targets are gone: nothing", () => {
      expect(offer(arena({}))).toEqual([]);
      expect(offer(arena({ sustaining: { "soul-scream": sustainRecord({ roundsSustained: 6 }) } }))).toEqual([]);
      expect(offer(arena({ sustaining: { "soul-scream": sustainRecord({ targets: [{ id: "cb-gone", outcome: "failure" }] }) } }))).toEqual([]);
      const dead = arena({ sustaining: { "soul-scream": sustainRecord() } });
      dead.foe.isDefeated = true;
      expect(offer(dead)).toEqual([]);
    });
    it("a changed Effortless Impulse text offers nothing", () => {
      const changed = feat();
      changed.system.description.value = changed.system.description.value.replace("one of your active impulses", "all of your active impulses");
      expect(offer(arena({ sustaining: { "soul-scream": sustainRecord() }, item: changed }))).toEqual([]);
    });
    it("a non-agent reactor never fires through emitTurnStart", async () => {
      const a = arena({ sustaining: { "soul-scream": sustainRecord() }, agent: false });
      const resolve = vi.fn(async () => []);
      setOwnEventDeps({ loadTriggerTable: async () => {}, resolveReactions: resolve });
      await emitTurnStart(a.combat);
      expect(resolve).not.toHaveBeenCalled();
    });
  });

  describe("the real turn-start path: emitTurnStart -> decision -> Sustain", () => {
    async function run({ a, pick, before = null }) {
      const asked = [];
      setOwnEventDeps({
        loadTriggerTable: async () => {},
        resolveReactions: (c, event, execute) =>
          resolveReactions(c, event, async (chosen, decision) => { await before?.(); return execute(chosen, decision); }, {
            requestDecisionFor: () => async ({ candidates }) => {
              asked.push(candidates.map((x) => x.id));
              return { candidateId: pick === "decline" ? "decline" : `reaction:effortless-impulse:cb-kin:${pick}` };
            },
          }),
      });
      await emitTurnStart(a.combat);
      return asked;
    }
    const sustainingOf = (a) => a.kin.actor.getFlag(MODULE_ID, "sustaining");

    it("asks once, then Sustains the chosen record through the real executeSustain: one more round, the expiry moved, no action spent", async () => {
      const a = arena({ sustaining: { "soul-scream": sustainRecord() } });
      const asked = await run({ a, pick: "soul-scream" });
      expect(asked).toEqual([["reaction:effortless-impulse:cb-kin:soul-scream", "decline"]]);
      const record = sustainingOf(a)["soul-scream"];
      expect(record.roundsSustained).toBe(1);
      expect(record.until).toEqual({ round: 2, turn: 1 }); // moved to the end of the sustainer's next turn
      expect(record.targets).toEqual([{ id: "cb-foe", outcome: "failure" }]);
      expect(a.combat.getFlag(MODULE_ID, "agentTurnState")).toBeUndefined(); // no action spent, no turn state written
    });
    it("a declined offer sustains nothing", async () => {
      const a = arena({ sustaining: { "soul-scream": sustainRecord() } });
      await run({ a, pick: "decline" });
      expect(sustainingOf(a)["soul-scream"].roundsSustained).toBe(0);
    });
    it("no record: the decision is never asked", async () => {
      const a = arena({});
      expect(await run({ a, pick: "soul-scream" })).toEqual([]);
    });
    it("fires once per turn start", async () => {
      const a = arena({ sustaining: { "soul-scream": sustainRecord() } });
      await run({ a, pick: "soul-scream" });
      const again = await run({ a, pick: "soul-scream" });
      expect(again).toEqual([]);
      expect(sustainingOf(a)["soul-scream"].roundsSustained).toBe(1);
    });
    it("re-checks at execution: when every target fell between the offer and the run, nothing is sustained and the record is left as it was", async () => {
      const a = arena({ sustaining: { "soul-scream": sustainRecord() } });
      await run({ a, pick: "soul-scream", before: () => { a.foe.isDefeated = true; } });
      expect(sustainingOf(a)["soul-scream"]).toEqual(sustainRecord());
    });
    it("re-checks at execution: a record that reached its cap in between is not sustained, and a defeated reactor does not run it", async () => {
      const capped = arena({ sustaining: { "soul-scream": sustainRecord() } });
      await run({ a: capped, pick: "soul-scream", before: () => { capped.kin.actor.getFlag(MODULE_ID, "sustaining")["soul-scream"].roundsSustained = 6; } });
      expect(sustainingOf(capped)["soul-scream"].roundsSustained).toBe(6);
      const down = arena({ sustaining: { "soul-scream": sustainRecord() } });
      await run({ a: down, pick: "soul-scream", before: () => { down.kin.combatant.isDefeated = true; } });
      expect(sustainingOf(down)["soul-scream"].roundsSustained).toBe(0);
    });
  });
});
