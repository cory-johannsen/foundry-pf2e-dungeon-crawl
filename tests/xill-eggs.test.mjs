// #3672 Task 1: how the affliction engine treats stage durations that total less than the Maximum Duration (Xill Eggs: stages of 8, 8, 4 and 1 hours =
// 21 h, Maximum Duration 24 h). It pins behaviour that is CONSISTENT WITH THE RULE (Player Core, Afflictions, pg. 430-431): "If a failure or critical
// failure would increase the stage beyond the highest listed stage, the affliction instead repeats the effects of the highest stage", and "any damage
// listed for a stage happens immediately when you reach that stage"; so each failed stage-4 save repeats the 2d6 bleed until the Maximum Duration ends the
// disease. No deviation, no engine change, no house rule. Reported in the PR body for the owner. Live shape: the marker is an effect item on the actor (`actor.itemTypes.effect`) with its record under
// flags[MODULE_ID].affliction; the world clock is game.time.worldTime seconds (the same numbers the clock seam feeds `onAfflictionTurn`).
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { MODULE_ID, onAfflictionTurn, hasExpired, nextSaveDue, loadAfflictionTable, resolveAfflictionForItem } from "../scripts/afflictions.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const H = 3600;
const DEF = {
  name: "Xill Eggs", slug: "xill-eggs", traits: ["disease"], level: 6, save: { type: "fortitude", dc: 24 }, maxDuration: 24 * H,
  stages: [
    { conditions: [], duration: 8 * H, text: "Stage 1: infested, no ill effect (8 hours)" },
    { conditions: [{ slug: "sickened", value: 1 }], duration: 8 * H, text: "Stage 2: Sickened 1 (8 hours)", lockedCondition: "sickened" },
    { conditions: [{ slug: "sickened", value: 2 }], duration: 4 * H, text: "Stage 3: Sickened 2 (4 hours)", lockedCondition: "sickened" },
    { conditions: [{ slug: "sickened", value: 2 }], duration: 1 * H, text: "Stage 4: Sickened 2 and 2d6 bleed (1 hour)", lockedCondition: "sickened", damage: [{ formula: "2d6", type: "bleed" }] },
  ],
};
const table = { entries: new Map([["xill-eggs", DEF]]), disabled: [] };

function marker(record) {
  const m = {
    id: "m1", type: "effect", name: "m", flags: { [MODULE_ID]: { affliction: structuredClone(record) } }, system: {},
    update: vi.fn(async (u) => {
      for (const [k, v] of Object.entries(u)) {
        if (k === "name") m.name = v;
        else if (k.startsWith("flags.")) m.flags[MODULE_ID].affliction = structuredClone(v);
      }
    }),
  };
  return m;
}
const start = { slug: "xill-eggs", name: "Xill Eggs", sourceTokenId: "x", exposedAtRound: 1, pending: false, stage: 1, stageStartedAt: 0, lastSaveAt: 0, afflictedAt: 0, appliedConditions: [], nextSaveBonus: 0 };

/** Hourly world clock from 0 to 26 h with every recurring save of `degree`: per hour `{ h, stage, saved, bled, ended }`, plus the total bleed count. */
async function run(degree) {
  const m = marker(start);
  const actor = { id: "a1", name: "Victim", items: [m], get itemTypes() { return { effect: actor.items }; }, deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.items = actor.items.filter((i) => !ids.includes(i.id)); }) };
  let now = 0;
  const applyDamage = vi.fn(async () => {});
  const rollSave = vi.fn(async () => degree);
  const deps = {
    table, worldTime: () => now, round: () => 0, rollSave, applyCondition: vi.fn(async () => true), removeCondition: vi.fn(async () => {}), applyDamage,
    post: vi.fn(async () => {}), whisper: vi.fn(async () => {}), lightFacts: () => ({ sunlit: false, magicalRank: null }), killTarget: vi.fn(async () => "defeated"),
  };
  const log = [];
  for (let h = 0; h <= 26; h++) {
    now = h * H;
    const before = { saves: rollSave.mock.calls.length, bleeds: applyDamage.mock.calls.length };
    const out = await onAfflictionTurn(null, { actor, name: actor.name }, deps);
    const rec = actor.items[0]?.flags?.[MODULE_ID]?.affliction ?? null;
    log.push({ h, stage: rec?.stage ?? null, saved: rollSave.mock.calls.length - before.saves, bled: applyDamage.mock.calls.length - before.bleeds, ended: out.ended });
  }
  return { log, bleeds: applyDamage.mock.calls.length, applyDamage, saves: rollSave.mock.calls.length };
}
const at = (r, h) => r.log.find((e) => e.h === h);

describe("a final stage shorter than the Maximum Duration (#3672 characterisation, engine unchanged)", () => {
  it("(a) a recurring save is due 1 hour into stage 4 (21 h after exposure) and then every hour: nextSaveDue ignores the Maximum Duration until it expires", () => {
    const rec = { ...start, stage: 4, stageStartedAt: 20 * H, lastSaveAt: 20 * H };
    expect(nextSaveDue(rec, DEF, 20 * H + H - 1)).toBe(false);
    expect(nextSaveDue(rec, DEF, 21 * H)).toBe(true);
    expect(hasExpired(rec, DEF, 24 * H - 1)).toBe(false);
    expect(hasExpired(rec, DEF, 24 * H)).toBe(true);
  });
  it("(b) every save failing: stage 1 -> 2 at 8 h, -> 3 at 16 h, -> 4 at 20 h (2d6 bleed on entry); at 21, 22 and 23 h the stage-4 save fails again, the stage clamps at 4 and the highest stage's effects (the bleed) REPEAT each time, as the rule says; the marker ends at 24 h", async () => {
    const r = await run("failure");
    expect([8, 16, 20].map((h) => at(r, h).stage)).toEqual([2, 3, 4]);
    expect([21, 22, 23].map((h) => [at(r, h).stage, at(r, h).saved, at(r, h).bled])).toEqual([[4, 1, 1], [4, 1, 1], [4, 1, 1]]);
    expect(at(r, 20).bled).toBe(1);
    expect(r.bleeds).toBe(4); // entry at 20 h, then re-entered at 21, 22 and 23 h
    expect(r.applyDamage.mock.calls.every(([, d]) => d.formula === "2d6" && d.type === "bleed")).toBe(true);
    expect(at(r, 24)).toMatchObject({ stage: null, ended: 1 }); // Maximum Duration ends it, never the last stage's own 1 hour
    expect(r.saves).toBe(3 + 3); // 8, 16, 20 h stage saves and the three stage-4 saves
  });
  it("(c) every save succeeding: stage 1 improves to the end at 8 h (stage 0 = cured) and nothing bleeds", async () => {
    const r = await run("success");
    expect(at(r, 8)).toMatchObject({ stage: null, ended: 1 });
    expect(r.bleeds).toBe(0);
  });
});

// #3672 Task 2: the reviewed `xill-eggs` row, from the real pf2e 8.7.2 Xill's own passive "Xill Eggs" item.
const data = checkPf2eDataDir();
if (!data.ok) throw new Error(data.reason);
const raw = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
const real = loadAfflictionTable(raw, { hashOf: descriptionHash });
const xillItem = () => structuredClone(JSON.parse(readFileSync(`${data.packsDir}/pathfinder-bestiary-2/xill.json`, "utf8")).items.find((i) => i.name === "Xill Eggs"));

describe("the xill-eggs row (#3672)", () => {
  it("is in the validated table (not disabled) and resolves from the Xill's own item by its hash", () => {
    expect(real.disabled.filter((d) => d.slug === "xill-eggs")).toEqual([]);
    const item = xillItem();
    expect(resolveAfflictionForItem("Xill Eggs", item.system.description.value, real, descriptionHash)?.slug).toBe("xill-eggs");
  });
  it("carries the pack's numbers: Fortitude DC 24, Maximum Duration 24 hours, stages of 8/8/4/1 hours, Sickened 1/2/2 locked from stage 2, 2d6 bleed on stage 4 only", () => {
    const def = real.entries.get("xill-eggs");
    expect(def).toMatchObject({ name: "Xill Eggs", traits: ["disease"], level: 6, save: { type: "fortitude", dc: 24 }, maxDuration: 24 * H });
    expect(def.stages.map((s) => s.duration)).toEqual([8 * H, 8 * H, 4 * H, 1 * H]);
    expect(def.stages.map((s) => s.conditions)).toEqual([[], [{ slug: "sickened", value: 1 }], [{ slug: "sickened", value: 2 }], [{ slug: "sickened", value: 2 }]]);
    expect(def.stages.map((s) => s.lockedCondition)).toEqual([undefined, "sickened", "sickened", "sickened"]);
    expect(def.stages.map((s) => s.damage)).toEqual([undefined, undefined, undefined, [{ formula: "2d6", type: "bleed" }]]);
    expect(def.reviewed).toMatchObject({ book: "pathfinder-bestiary-2", textHash: descriptionHash(xillItem().system.description.value) });
  });
  it("a changed Xill Eggs text no longer matches the pinned row (the exposure then refuses, the Implant card stays)", () => {
    const item = xillItem();
    const changed = item.system.description.value.replace("dc:24", "dc:25");
    expect(resolveAfflictionForItem("Xill Eggs", changed, real, descriptionHash)?.reviewed?.textHash).not.toBe(descriptionHash(changed));
    expect(real.entries.get("xill-eggs").reviewed.textHash).not.toBe(descriptionHash(changed));
  });
});
