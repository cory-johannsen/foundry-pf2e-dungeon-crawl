import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { SOUL_MODE_SETTING, SOUL_TIMEOUT_SETTING } from "../scripts/npc-dying-abilities.mjs";

const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
const lang = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
const block = (key) => src.match(new RegExp(`game\\.settings\\.register\\(MODULE_ID, ${key}, \\{[\\s\\S]*?\\n  \\}\\);`));

describe("#1188 soul-ability settings", () => {
  it("names the settings", () => {
    expect(SOUL_MODE_SETTING).toBe("soulAbilitiesOnPcs");
    expect(SOUL_TIMEOUT_SETTING).toBe("soulAbilityConfirmTimeoutS");
  });
  it("soulAbilitiesOnPcs is a world, visible String choice defaulting to automatic", () => {
    const b = block("SOUL_MODE_SETTING");
    expect(b).not.toBeNull();
    expect(b[0]).toMatch(/scope: "world"/);
    expect(b[0]).toMatch(/config: true/);
    expect(b[0]).toMatch(/type: String/);
    expect(b[0]).toMatch(/default: "automatic"/);
    for (const c of ["automatic", "confirm", "never"]) expect(b[0]).toMatch(new RegExp(`${c}: "PF2EDC\\.Settings\\.SoulAbilitiesOnPcs\\.`));
  });
  it("soulAbilityConfirmTimeoutS is a world Number defaulting to 120, range 15-900", () => {
    const b = block("SOUL_TIMEOUT_SETTING");
    expect(b).not.toBeNull();
    expect(b[0]).toMatch(/scope: "world"/);
    expect(b[0]).toMatch(/config: true/);
    expect(b[0]).toMatch(/type: Number/);
    expect(b[0]).toMatch(/range: \{ min: 15, max: 900/);
    expect(b[0]).toMatch(/default: 120/);
  });
  it("has the four localized strings", () => {
    for (const k of [
      "PF2EDC.Settings.SoulAbilitiesOnPcs.Name", "PF2EDC.Settings.SoulAbilitiesOnPcs.Hint",
      "PF2EDC.Settings.SoulAbilitiesOnPcs.Automatic", "PF2EDC.Settings.SoulAbilitiesOnPcs.Confirm", "PF2EDC.Settings.SoulAbilitiesOnPcs.Never",
      "PF2EDC.Settings.SoulAbilityConfirmTimeoutS.Name", "PF2EDC.Settings.SoulAbilityConfirmTimeoutS.Hint",
    ]) expect(typeof lang[k], k).toBe("string");
    expect(lang["PF2EDC.Settings.SoulAbilitiesOnPcs.Hint"]).toBe("How monsters may use Drain Soul and Trap Soul on dying player characters.");
    expect(lang["PF2EDC.Settings.SoulAbilityConfirmTimeoutS.Hint"]).toBe("How long the GM confirmation card waits before counting as a decline.");
  });
});

describe("#1188 module wiring", () => {
  it("binds the soul card buttons with answerSoulConfirm on renderChatMessageHTML", () => {
    expect(src).toMatch(/bindSoulConfirmCard\(message, html, \{[^}]*answer: answerSoulConfirm/);
    expect(src).toMatch(/from "\.\/soul-confirm\.mjs"/);
  });
  it("expires pending soul cards when a combat is deleted", () => {
    const hook = src.match(/async function runCombatEndCleanup\(combat\) \{[\s\S]*?\n\}\n/)[0]; // #4319: the deleteCombat cleanup is a tracked function
    expect(hook).toContain("expireSoulConfirmsForCombat(combat)");
  });
});
