// #4417: module.mjs wiring of the scratch turn hooks, and the drift pin: every turn-change call in module.mjs's first updateCombat handler is either run by runTurnHandlers
// (START_HANDLERS / END_HANDLERS) or named in EXCLUDED_HANDLERS, so a new turn-start step cannot be added without a decision about the hook.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { START_HANDLERS, END_HANDLERS, EXCLUDED_HANDLERS } from "../scripts/scratch-turn-handlers.mjs";

const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");

/** The body of the first `Hooks.on("updateCombat", async (combat, changes) => {` handler, by brace matching. */
function updateCombatBody() {
  const at = src.indexOf('Hooks.on("updateCombat", async (combat, changes) => {');
  expect(at).toBeGreaterThan(-1);
  let i = src.indexOf("{", src.indexOf("=>", at));
  let depth = 0;
  const start = i;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) break;
  }
  return src.slice(start, i + 1);
}
const NOT_HANDLERS = new Set(["hasPendingBlasts", "watchPf2eTurnEvents", "combatSideStatus"]); // read-only helpers of the #4370 watcher, not turn steps
/** Names of functions called with the combat as their first argument. */
const calledNames = () => [...new Set([...updateCombatBody().matchAll(/\b([A-Za-z_]\w*)\(\s*combat\b/g)].map((m) => m[1]))].filter((n) => !NOT_HANDLERS.has(n) && !n.startsWith("sweep"));
const ALIAS = { runAuraEnterTurnEvents: ["runAuraEnterStartHalf", "runAuraEnterEndHalf"] };

describe("wiring", () => {
  it("module.mjs calls createScratchTurnApi once, inside the testing api's extraApi", () => {
    expect(src.match(/createScratchTurnApi\(/g)).toHaveLength(1);
    const line = src.split("\n").find((l) => l.includes("createScratchTurnApi({"));
    expect(line).toMatch(/extraApi: \{/);
  });
  it("the handler table has an entry for every START and END name, and only those", () => {
    const block = src.slice(src.indexOf("const SCRATCH_TURN_HANDLERS = {"), src.indexOf("};", src.indexOf("const SCRATCH_TURN_HANDLERS = {")));
    const keys = [...block.matchAll(/^ {2}([A-Za-z]\w*):/gm)].map((m) => m[1]);
    expect(keys.sort()).toEqual([...START_HANDLERS, ...END_HANDLERS].sort());
  });
  it("the entry hook runs the production entry checks, the production core and the production position reader", () => {
    expect(src).toMatch(/createScratchTurnApi\(\{[^\n]*run: runAuraEntryChecks, core: AURA_ENTER_CORE, positionOf: tokenPositionOf, combatantForTokenId: troopCombatantForTokenId/);
  });
});

describe("drift pin (#4417)", () => {
  const listed = new Set([...START_HANDLERS, ...END_HANDLERS, ...EXCLUDED_HANDLERS]);
  it("every turn step of the updateCombat handler is listed or excluded", () => {
    for (const name of calledNames()) {
      const covered = listed.has(name) || (ALIAS[name] ?? []).every((n) => listed.has(n)) && name in ALIAS;
      expect(covered, `updateCombat calls ${name}(combat...) which is in none of START_HANDLERS, END_HANDLERS, EXCLUDED_HANDLERS (scratch-turn-handlers.mjs, #4417): decide whether runTurnHandlers must run it`).toBe(true);
    }
  });
  it("every listed or excluded name is still called by the handler (a renamed step cannot linger)", () => {
    const called = new Set(calledNames());
    for (const name of [...START_HANDLERS, ...END_HANDLERS, ...EXCLUDED_HANDLERS]) {
      const via = Object.entries(ALIAS).find(([, halves]) => halves.includes(name))?.[0];
      expect(called.has(name) || (via && called.has(via)), `${name} is listed for #4417 but updateCombat no longer calls it`).toBe(true);
    }
  });
  it("the handler names that the hook runs are never also excluded", () => {
    for (const n of EXCLUDED_HANDLERS) expect([...START_HANDLERS, ...END_HANDLERS]).not.toContain(n);
  });
});
