import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { setSuspendBrandTable, validateSuspendBrandTable, executeSuspendSoul, suspendedHealing, suspensionsOn, SUSPEND_SOUL_FAMILY } from "../scripts/suspend-soul.mjs";
import { BRAND_FAMILY, executeBrand, REPENT_FLAG } from "../scripts/brand-of-impenitent.mjs";
import { rollNpcAbilitySave } from "../scripts/dungeon-combat.mjs";
import { rollSkillAgainstDc } from "../scripts/combat-primitives.mjs";
import { actorOf, brandPackEffect, combatOf, liveItem, packItem, pack, MODULE } from "./helpers/suspend-brand-world.mjs";

// #3279: a PLAYER-CHARACTER target already uses the module's own save path for Brand of the Impenitent's single save, Suspend Soul's first save and
// Suspend Soul's new Will save on a magical heal. #2381's GM-whisper flow is only for scheduled repeat saves, and neither ability schedules one. These
// tests pin that (no production change). The save path is the REAL `rollNpcAbilitySave` (what `costScaledDeps()` hands both executors) and the REAL
// `rollSkillAgainstDc` (what module.mjs hands the heal wrapper), each rolling the character's own statistic.
// LIVE SHAPE: a character's `actor.saves.will` is a Statistic with `.roll(args) -> { degreeOfSuccess, total, dice }` and `actor.getStatistic("will")` returns it.
// UNVERIFIED LIVE (plan Task 2 Step 1, the ops-verifier's read-only query): that `actor.saves.will` reads on a zz player character and that
// `rollNpcAbilitySave` rolls it without a GM prompt.
const table = validateSuspendBrandTable(JSON.parse(readFileSync(new URL("../data/npc-suspend-brand.json", import.meta.url), "utf8"))).entries;
const NOW = 7000;
const EFFECT_UUID = "Compendium.pf2e.bestiary-effects.Item.BmAw66zEkifSvOtg";

let chat;
beforeEach(() => {
  setSuspendBrandTable(table);
  chat = vi.fn(async () => {});
  globalThis.ChatMessage = { create: chat, getWhisperRecipients: () => [] };
  globalThis.game = { time: { worldTime: NOW }, users: { activeGM: { isSelf: true } }, user: { isGM: true, flags: {}, update: vi.fn(async () => {}) }, messages: { contents: [] }, combats: { contents: [] } };
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === EFFECT_UUID ? { toObject: () => brandPackEffect() } : null));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { setSuspendBrandTable(null); vi.restoreAllMocks(); delete globalThis.game; delete globalThis.fromUuid; delete globalThis.ChatMessage; });

/** A player character whose Will is a live-shaped statistic; `degree` is the roll's degreeOfSuccess (0-3). */
function character(id, degree, extra = {}) {
  const actor = actorOf(id, { type: "character", ...extra });
  const roll = vi.fn(async () => ({ degreeOfSuccess: degree, total: 20, dice: [{ faces: 20, total: 10 }] }));
  actor.saves = { will: { roll, mod: 5 } };
  actor.getStatistic = (slug) => actor.saves[slug] ?? null;
  actor.hasPlayerOwner = true;
  return { actor, roll };
}
const whispers = () => chat.mock.calls.filter(([m]) => m?.whisper?.length);

describe.runIf(pack.ok)("Brand of the Impenitent: a character target rolls its own Will through rollNpcAbilitySave", () => {
  it("one roll against DC 26 with no dialog, the degree sets the duration, no GM whisper, and the toggle is cleared", async () => {
    const item = liveItem(packItem("Balisse", "Brand of the Impenitent"));
    item.system.frequency.value = 1;
    const b = actorOf("b", { name: "Balisse", items: [item] });
    const t = character("t", 1); // degree 1 = failure
    const w = combatOf([{ id: "b", square: 0, actor: b }, { id: "t", square: 3, actor: t.actor, disposition: 1, flags: { [MODULE]: { [REPENT_FLAG]: true } } }]);
    const r = await executeBrand(w.combat, w.who("b"), { family: BRAND_FAMILY, itemId: item.id, cost: 2, targetId: "t" }, item, { rollSave: rollNpcAbilitySave, worldTime: () => NOW, lineOfSight: () => true });
    expect(r.performed).toBe(true);
    expect(t.roll).toHaveBeenCalledTimes(1);
    expect(t.roll.mock.calls[0][0]).toMatchObject({ dc: { value: 26 }, skipDialog: true, createMessage: true });
    expect(t.actor.itemTypes.effect.filter((e) => e.flags[MODULE]?.brandOfTheImpenitent)).toHaveLength(1);
    expect(whispers()).toEqual([]);
    expect(r.gmNote ?? "").not.toMatch(/by hand/);
    expect(w.combat.setFlag).not.toHaveBeenCalled(); // no scheduled repeat save is recorded on the combat
    expect(t.actor.setFlag).not.toHaveBeenCalled();
  });
});

describe.runIf(pack.ok)("Suspend Soul: a character's first Will save and its heal-triggered Will save", () => {
  const frozen = async (degree) => {
    const item = liveItem(packItem("Quintessivore", "Suspend Soul"));
    const q = actorOf("q", { name: "Quintessivore", items: [item] });
    const t = character("t", degree, { hp: 0, dying: 3 });
    const w = combatOf([{ id: "q", square: 0, actor: q }, { id: "t", square: 2, actor: t.actor }]);
    const r = await executeSuspendSoul(w.combat, w.who("q"), { family: SUSPEND_SOUL_FAMILY, itemId: item.id, cost: 1, targetId: "t" }, item, { rollSave: rollNpcAbilitySave, worldTime: () => NOW, lineOfSight: () => true });
    return { r, t, w };
  };
  it("the first save rolls the character's Will once (DC 29), no dialog, no whisper, and a failure suspends it", async () => {
    const { r, t, w } = await frozen(1);
    expect(r.performed).toBe(true);
    expect(t.roll).toHaveBeenCalledTimes(1);
    expect(t.roll.mock.calls[0][0]).toMatchObject({ dc: { value: 29 }, skipDialog: true });
    expect(suspensionsOn(t.actor, NOW)).toHaveLength(1);
    expect(whispers()).toEqual([]);
    expect(w.combat.setFlag).not.toHaveBeenCalled(); // no scheduled repeat save
  });
  it("a heal-triggered Will save rolls the character's statistic through rollSkillAgainstDc (module.mjs's roller): a success ends the effect, no prompt", async () => {
    const { t } = await frozen(1);
    t.roll.mockClear();
    t.roll.mockResolvedValue({ degreeOfSuccess: 2, total: 40, dice: [{ faces: 20, total: 18 }] }); // success
    const whisper = vi.fn(async () => {});
    const heal = { damage: -12, token: { id: "tok" }, item: { type: "spell", system: { traits: { value: ["healing", "vitality"], traditions: ["divine"] } }, traits: new Set(["healing", "vitality"]) } };
    const out = await suspendedHealing(t.actor, heal, { whisper, rollSave: async (actor, dc) => { const r = await rollSkillAgainstDc(actor, "will", dc); return r ? { outcome: r.degree } : null; } });
    expect(out).toBe(heal);
    expect(t.roll).toHaveBeenCalledTimes(1);
    expect(t.roll.mock.calls[0][0]).toMatchObject({ dc: { value: 29 }, createMessage: true });
    expect(suspensionsOn(t.actor, NOW)).toEqual([]);
    expect(whispers()).toEqual([]);
  });
});
