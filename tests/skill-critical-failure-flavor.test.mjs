import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  randomSkillCriticalFailureFlavor,
  announceSkillCriticalFailure,
} from "../scripts/skill-critical-failure-flavor.mjs";

function install() {
  globalThis.game = {
    i18n: { localize: (k) => k, format: (k, d) => `${k}|${JSON.stringify(d)}` },
  };
}

describe("#604 randomSkillCriticalFailureFlavor", () => {
  it("picks one of the 8 pool entries", () => {
    install();
    const seen = new Set();
    for (let i = 0; i < 8; i += 1) seen.add(randomSkillCriticalFailureFlavor(() => i / 8));
    expect(seen.size).toBe(8);
  });
  it("never imports dungeon-critical-deck", () => {
    const src = readFileSync(new URL("../scripts/skill-critical-failure-flavor.mjs", import.meta.url), "utf8");
    expect(src).not.toMatch(/^import .*dungeon-critical-deck/m);
  });
  it("lang has all 8 lines and the chat key", () => {
    const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    for (let i = 0; i < 8; i += 1) expect(lang[`PF2EDC.Dungeon.SkillCriticalFailureFlavor.${i}`]).toBeTruthy();
    expect(lang["PF2EDC.Dungeon.SkillCriticalFailureChat"]).toBeTruthy();
  });
});

describe("#604 announceSkillCriticalFailure", () => {
  it("posts a chat message", async () => {
    install();
    const chatCreate = vi.fn(async () => {});
    await announceSkillCriticalFailure("Alice", "diplomacy", { chatCreate, rng: () => 0 });
    expect(chatCreate).toHaveBeenCalledWith({
      content: 'PF2EDC.Dungeon.SkillCriticalFailureChat|{"name":"Alice","skill":"diplomacy","flavor":"PF2EDC.Dungeon.SkillCriticalFailureFlavor.0"}',
    });
  });
});
