import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  loadAfflictionTable, handleAfflictionMessage, classifyTreatMessage, treatBonus, afflictionCounteractTarget, MODULE_ID,
} from "../scripts/afflictions.mjs";

const raw = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
const table = loadAfflictionTable(raw, { hashOf: descriptionHash });
const { shapes } = JSON.parse(readFileSync(new URL("./fixtures/affliction-message-shapes.json", import.meta.url), "utf8"));

function marker(slug, over = {}) {
  const m = {
    id: `id-${slug}`, type: "effect", name: slug,
    flags: { [MODULE_ID]: { affliction: { slug, name: slug, pending: false, stage: 1, lastSaveAt: 0, afflictedAt: 0, appliedConditions: [{ slug: "clumsy", value: 1 }], nextSaveBonus: 0, ...over } } },
    update: vi.fn(async (u) => { for (const [k, v] of Object.entries(u)) if (k.startsWith("flags.")) m.flags[MODULE_ID].affliction = structuredClone(v); }),
  };
  return m;
}
function setup(markers, { gm = true } = {}) {
  const actor = {
    name: "Victim", items: markers, get itemTypes() { return { effect: actor.items }; },
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.items = actor.items.filter((i) => !ids.includes(i.id)); }),
  };
  const removed = [];
  const deps = {
    table, hashOf: descriptionHash, isActiveGm: () => gm,
    targetActors: vi.fn(async () => [actor]),
    worldTime: () => 0, round: () => 1,
    removeCondition: vi.fn(async (_t, s) => { removed.push(s); }),
    post: vi.fn(async () => {}), whisper: vi.fn(async () => {}),
  };
  return { actor, deps, removed };
}
const msg = (shape) => structuredClone(shapes[shape]);

describe("treatBonus", () => {
  it("is +4 / +2 / 0 / -2 by degree", () => {
    expect(treatBonus("criticalSuccess")).toBe(4);
    expect(treatBonus("success")).toBe(2);
    expect(treatBonus("failure")).toBe(0);
    expect(treatBonus("criticalFailure")).toBe(-2);
    expect(treatBonus("nonsense")).toBe(0);
  });
});

describe("classifyTreatMessage", () => {
  it("reads Treat Poison and Treat Disease checks and ignores everything else", () => {
    expect(classifyTreatMessage(msg("treatPoisonSuccess"))).toEqual({ trait: "poison", degree: "success", targetActorUuid: "Actor.victim" });
    expect(classifyTreatMessage(msg("treatDiseaseSuccess")).trait).toBe("disease");
    expect(classifyTreatMessage(msg("otherMedicineAction"))).toBeNull();
    expect(classifyTreatMessage(msg("counteractAtVictim"))).toBeNull();
    expect(classifyTreatMessage({})).toBeNull();
    expect(classifyTreatMessage(msg("treatPoisonNoOutcome"))).toBeNull();
  });
});

describe("handleAfflictionMessage: Treat Poison / Disease", () => {
  it.each([["treatPoisonCriticalSuccess", 4], ["treatPoisonSuccess", 2], ["treatPoisonCriticalFailure", -2]])("%s writes nextSaveBonus %s on the matching poison marker", async (shape, bonus) => {
    const poison = marker("numbing-toxin");
    const disease = marker("black-apoxia");
    const { deps } = setup([poison, disease]);
    expect(await handleAfflictionMessage(msg(shape), deps)).toBe("treated");
    expect(poison.flags[MODULE_ID].affliction.nextSaveBonus).toBe(bonus);
    expect(disease.flags[MODULE_ID].affliction.nextSaveBonus).toBe(0);
  });

  it("a failure changes nothing; Treat Disease targets the disease marker", async () => {
    const poison = marker("numbing-toxin");
    const { deps } = setup([poison]);
    expect(await handleAfflictionMessage(msg("treatPoisonFailure"), deps)).toBe("ignored");
    expect(poison.update).not.toHaveBeenCalled();
    const disease = marker("black-apoxia");
    const s = setup([poison, disease]);
    expect(await handleAfflictionMessage(msg("treatDiseaseSuccess"), s.deps)).toBe("treated");
    expect(disease.flags[MODULE_ID].affliction.nextSaveBonus).toBe(2);
  });

  it("is ignored when the target has no matching affliction, for a pending marker, and on a non-GM client", async () => {
    expect(await handleAfflictionMessage(msg("treatPoisonSuccess"), setup([]).deps)).toBe("ignored");
    const pending = marker("numbing-toxin", { pending: true, stage: 0 });
    expect(await handleAfflictionMessage(msg("treatPoisonSuccess"), setup([pending]).deps)).toBe("ignored");
    const m = marker("numbing-toxin");
    const s = setup([m], { gm: false });
    expect(await handleAfflictionMessage(msg("treatPoisonSuccess"), s.deps)).toBe("ignored");
    expect(s.deps.targetActors).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
  });
});

describe("handleAfflictionMessage: counteract", () => {
  it("a counteract that beats the affliction removes it and its conditions", async () => {
    const m = marker("numbing-toxin"); // level 4 -> counteract rank 2, DC 20; total 30, rank 3
    const { actor, deps, removed } = setup([m]);
    expect(await handleAfflictionMessage(msg("counteractAtVictim"), deps)).toBe("removed");
    expect(removed).toEqual(["clumsy"]);
    expect(actor.items).toHaveLength(0);
  });

  it("a counteract that does not beat it leaves the affliction", async () => {
    const m = marker("black-apoxia", { appliedConditions: [] }); // level 6 -> rank 3 vs counteractor rank 3 on a success: beaten? rank <= 3 yes
    const message = msg("counteractAtVictim");
    message.rolls[0].total = 10; // below DC 24: failure, counteractor rank 3 vs affliction rank 3 -> not less
    const { actor, deps } = setup([m]);
    expect(await handleAfflictionMessage(message, deps)).toBe("ignored");
    expect(actor.items).toHaveLength(1);
  });

  it("ignores a counteract at a creature with no affliction, a curse effect, and an unreadable message", async () => {
    const curse = { id: "c", type: "effect", flags: { [MODULE_ID]: { curse: { counteractDC: 20, counteractLevel: 1 } } } };
    expect(await handleAfflictionMessage(msg("counteractAtVictim"), setup([curse]).deps)).toBe("ignored");
    const broken = msg("counteractAtVictim");
    broken.flags.pf2e.context.notes = [];
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await handleAfflictionMessage(broken, setup([marker("numbing-toxin")]).deps)).toBe("ignored");
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("afflictionCounteractTarget exposes the definition's level as rank basis and the save DC", () => {
    expect(afflictionCounteractTarget(table.entries.get("numbing-toxin"))).toEqual({ counteractDC: 20, counteractLevel: 4 });
  });
});
