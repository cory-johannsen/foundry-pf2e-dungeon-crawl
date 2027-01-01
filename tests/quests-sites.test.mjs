// #4270 Task 3: the one-line hook sites. populateSlotEncounter (dungeon-scene.mjs) names the quest foe right after the encounter is generated; module.mjs registers the
// defeat hook; claimTreasureFor reports the treasure taken. Names are made up.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";

const gen = vi.hoisted(() => ({ calls: [], tokens: [] }));
vi.mock("../scripts/encounter-generator.mjs", async (orig) => ({
  ...(await orig()),
  generateEncounter: vi.fn(async (args) => { gen.calls.push(args); }),
}));
const marked = vi.hoisted(() => ({ calls: [], fail: false }));
vi.mock("../scripts/quest-foe.mjs", async (orig) => ({
  ...(await orig()),
  markQuestFoe: vi.fn(async (...a) => { marked.calls.push(a); if (marked.fail) throw new Error("boom"); return null; }),
}));

const src = (rel) => readFileSync(new URL(`../scripts/${rel}`, import.meta.url), "utf8");

describe("quest hook sites (#4270)", () => {
  it("populateSlotEncounter calls markQuestFoe(scene, roomId) after generateEncounter resolved", async () => {
    globalThis.foundry = { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (B) => B } }, utils: {} };
    globalThis.game = { settings: { get: () => ({}) }, i18n: { localize: (k) => k } };
    const { populateSlotEncounter } = await import("../scripts/dungeon-scene.mjs");
    const scene = { id: "s" };
    await populateSlotEncounter(scene, "room-3", { rect: { gx: 1, gy: 1, gw: 4, gh: 4 }, seed: "x" });
    expect(gen.calls).toHaveLength(1);
    expect(marked.calls).toEqual([[scene, "room-3"]]);
  });
  it("module.mjs registers the quest foe's defeat hook on updateCombatant, beside the other defeat handlers", () => {
    const m = src("module.mjs");
    expect(m).toContain('import { handleQuestFoeDefeated } from "./quest-foe.mjs";');
    expect(m).toMatch(/Hooks\.on\("updateCombatant", \(combatant, changes\) => handleQuestFoeDefeated\(combatant, changes \?\? \{\}\)\);/);
  });
  it("module.mjs registers the reward payment as the quest change handler at load", () => {
    const m = src("module.mjs");
    expect(m).toContain('import { handleQuestChanges } from "./quest-rewards.mjs";');
    expect(m).toContain('import { setQuestChangeHandler } from "./dungeon-runner.mjs";');
    expect(m).toMatch(/^setQuestChangeHandler\(handleQuestChanges\);/m);
  });
  it("claimTreasureFor reports the claimed treasure to the quest plan for the current room, inside the party branch, before the room resolves", () => {
    const a = src("ui/dungeon-app.mjs");
    const body = a.slice(a.indexOf("export async function claimTreasureFor"), a.indexOf("export async function continueNarrativeRoom"));
    const i = body.indexOf('applyQuestEvent(sceneId, { type: "itemTaken", roomId: currentRoom.id })');
    expect(i).toBeGreaterThan(body.indexOf("await grantTreasureReward("));
    expect(i).toBeLessThan(body.indexOf("await resolveCurrentRoom(true"));
  });
});
