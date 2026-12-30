// #4271: the combat-end steps run in sequence; one failing step must be logged (#4271) and must not skip the rest.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const mocks = vi.hoisted(() => ({ memory: vi.fn(async () => {}), events: vi.fn(async () => {}), rages: vi.fn(async () => {}), forms: vi.fn(async () => {}), toggles: vi.fn(async () => {}) }));
vi.mock("../scripts/ability-memory.mjs", async (orig) => ({ ...(await orig()), clearAllAbilityMemory: mocks.memory }));
vi.mock("../scripts/creature-events.mjs", async (orig) => ({ ...(await orig()), clearCreatureEvents: mocks.events }));
vi.mock("../scripts/npc-rage-execute.mjs", async (orig) => ({ ...(await orig()), endRages: mocks.rages }));
vi.mock("../scripts/npc-prose-execute.mjs", async (orig) => ({ ...(await orig()), endForms: mocks.forms, endProseToggles: mocks.toggles }));

import { endProseTogglesAtCombatEnd } from "../scripts/dungeon-combat.mjs";
import { noteDamageSource, takeDamageSource } from "../scripts/npc-trigger-abilities.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

let err;
beforeEach(() => {
  installGlobals();
  err = vi.spyOn(console, "error").mockImplementation(() => {});
  for (const m of Object.values(mocks)) m.mockReset().mockResolvedValue(undefined);
  game.combats = { contents: [], has: () => true, get: () => undefined };
});
afterEach(() => vi.restoreAllMocks());

const combat = { id: "c1", combatants: [], getFlag: () => undefined };
const logged = () => err.mock.calls.map((c) => String(c[0]) + " " + String(c[1] ?? "")).join("\n");

describe("endProseTogglesAtCombatEnd isolates its steps (#4271)", () => {
  it("every step runs when none fails", async () => {
    await endProseTogglesAtCombatEnd(combat);
    for (const m of Object.values(mocks)) expect(m).toHaveBeenCalledTimes(1);
  });
  for (const [name, key] of [["prose toggles", "toggles"], ["forms", "forms"], ["rages", "rages"], ["ability memory", "memory"], ["creature events", "events"]]) {
    it(`a throwing ${name} step is logged with #4271 and the others still run`, async () => {
      mocks[key].mockRejectedValue(new Error("boom"));
      await expect(endProseTogglesAtCombatEnd(combat)).resolves.toBeUndefined();
      for (const m of Object.values(mocks)) expect(m).toHaveBeenCalledTimes(1);
      expect(logged()).toContain("#4271");
      expect(logged()).toContain("boom");
    });
  }
  it("a throw in the first step still clears the damage-source notes and runs the last step", async () => {
    mocks.toggles.mockRejectedValue(new Error("boom"));
    noteDamageSource("actor-y", { attackerCombatantId: "a", damageTypes: [], kind: "strike" });
    await endProseTogglesAtCombatEnd(combat);
    expect(takeDamageSource("actor-y")).toBeNull();
    expect(mocks.events).toHaveBeenCalledTimes(1);
  });
});
