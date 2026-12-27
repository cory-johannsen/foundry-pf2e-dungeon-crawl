import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { stripSource, parseSymbols, symbolDeps, components } from "../tools/combat-symbol-graph.mjs";

// #2728 PR 1: the cut of the recursive group in scripts/dungeon-combat.mjs. The 69-, 8- and 3-symbol strongly connected
// components of #2388's report are broken by eight seams (scripts/combat-seams.mjs); this guards that no component above one
// symbol comes back, that the seams are registered before anything can call them, and that in-group symbols call them through
// `seam.`.
const SEAMS = [
  "applyDefeatIfReducedToZero",
  "strideByPosture",
  "executeAllyProtectionBody",
  "executeAttackTriggeredReaction",
  "interceptSpellCasting",
  "armAgentTimeout",
  "computeNpcSelfEntries",
  "executeNpcSelfCandidate",
];
const CORE = new URL("../scripts/dungeon-combat.mjs", import.meta.url).pathname;
const src = readFileSync(CORE, "utf8");
// #2728 PR 3: call sites that moved with their functions (the seam call count is over the core and the moved modules together).
const withModules = [src, ...["combat-base-reactions.mjs", "combat-ability-reactions.mjs", "combat-spell-executors.mjs", "combat-strike-reactions.mjs", "combat-death-and-movement.mjs", "combat-strike-executors.mjs", "combat-agent-turn.mjs", "combat-agent-loop.mjs"].map((f) => readFileSync(new URL(`../scripts/${f}`, import.meta.url), "utf8"))].join("\n"); // #2728 PR 4: + combat-ability-reactions.mjs; PR 5: + combat-spell-executors.mjs; PR 6: + combat-strike-reactions.mjs; PR 11: + combat-agent-turn.mjs (one seam.armAgentTimeout site moved there; the count stays 5); PR 12: + combat-agent-loop.mjs (the other seam.armAgentTimeout sites; the count stays 5)

// The four column-0 load-time statements that hand core functions to other modules (they run while the core loads, so every
// seam must already be registered when they do).
const INJECTIONS = ["registerTurnStartFeatDeps", "setTrapSaveCover", "installInstantBackup", "installAllyReactions"];

const log = vi.hoisted(() => []);
vi.mock("../scripts/combat-seams.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, registerSeam: (name, fn) => (log.push(`seam:${name}`), real.registerSeam(name, fn)) };
});
vi.mock("../scripts/turn-start-feat-trigger.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, registerTurnStartFeatDeps: (...a) => (log.push("inject:registerTurnStartFeatDeps"), real.registerTurnStartFeatDeps(...a)) };
});
vi.mock("../scripts/trap-combat.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, setTrapSaveCover: (...a) => (log.push("inject:setTrapSaveCover"), real.setTrapSaveCover(...a)) };
});
vi.mock("../scripts/instant-backup.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, installInstantBackup: (...a) => (log.push("inject:installInstantBackup"), real.installInstantBackup(...a)) };
});
vi.mock("../scripts/gunslinger-ally-reactions.mjs", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, installAllyReactions: (...a) => (log.push("inject:installAllyReactions"), real.installAllyReactions(...a)) };
});

describe("recursive combat group cut (#2728)", () => {
  it("the symbol-graph tool finds no strongly connected component above one symbol in dungeon-combat.mjs", () => {
    const symbols = parseSymbols(src);
    const big = components(symbolDeps(symbols, src)).filter((c) => c.length > 1);
    expect(big.map((c) => `${c.length}: ${[...c].sort().slice(0, 6).join(", ")}`)).toEqual([]);
  });

  it("each seam is registered exactly once while the core loads, before every load-time injection statement", async () => {
    log.length = 0;
    vi.resetModules();
    await import("../scripts/dungeon-combat.mjs");
    const registered = log.filter((e) => e.startsWith("seam:")).map((e) => e.slice(5));
    expect([...registered].sort()).toEqual([...SEAMS].sort());
    const injections = log.filter((e) => e.startsWith("inject:")).map((e) => e.slice(7));
    expect([...injections].sort()).toEqual([...INJECTIONS].sort()); // all four statements ran (the mocks saw them)
    const lastSeam = Math.max(...log.map((e, i) => (e.startsWith("seam:") ? i : -1)));
    const firstInject = log.findIndex((e) => e.startsWith("inject:"));
    expect(lastSeam).toBeLessThan(firstInject);
  });

  it("the registrations sit at the top of the module body: before the first top-level declaration that is not an import", () => {
    const lines = src.split("\n");
    const regLines = SEAMS.map((n) => lines.findIndex((l) => l === `registerSeam("${n}", ${n});`));
    expect(regLines.every((i) => i >= 0)).toBe(true);
    for (const inj of INJECTIONS) {
      const at = lines.findIndex((l) => l.startsWith(`${inj}(`));
      expect(at).toBeGreaterThan(Math.max(...regLines));
    }
  });

  it("no in-group symbol refers to a seam name directly (the tool's identifier scan: only `seam.<name>` or outside-group callers)", () => {
    const symbols = parseSymbols(src);
    const deps = symbolDeps(symbols, src);
    const groupSeams = new Set(SEAMS);
    // Every symbol that refers to a seam name by identifier must not be able to be reached back from it: with the components
    // gone this is the same statement as the first test; here it is stated per seam so a failure names the offender.
    const comps = components(deps);
    const compOf = new Map();
    for (const c of comps) for (const n of c) compOf.set(n, c);
    const offenders = [];
    for (const [from, tos] of deps) {
      for (const to of tos) {
        if (groupSeams.has(to) && compOf.get(from) === compOf.get(to) && from !== to) offenders.push(`${from} -> ${to}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("an in-group call site routes through the seam (source scan)", () => {
    expect(src).toMatch(/^import \{ registerSeam, seam \} from "\.\/combat-seams\.mjs";/m);
    for (const n of SEAMS) expect(withModules).toContain(`seam.${n}`);
  });

  // ADDED LATE (after the rewrite; the mutation check showed the components guard alone leaves six rewritten sites unpinned,
  // because reverting one of them does not by itself recreate a cycle).
  it("every in-group call site goes through the seam: the per-seam count of `seam.<name>` in the core is pinned", () => {
    const COUNTS = {
      applyDefeatIfReducedToZero: 14,
      strideByPosture: 5,
      executeAllyProtectionBody: 1,
      executeAttackTriggeredReaction: 1,
      interceptSpellCasting: 1,
      armAgentTimeout: 5,
      computeNpcSelfEntries: 1,
      executeNpcSelfCandidate: 1,
    };
    expect(Object.keys(COUNTS).sort()).toEqual([...SEAMS].sort());
    const got = Object.fromEntries(SEAMS.map((n) => [n, (withModules.match(new RegExp(`(?<![\\w$.])seam\\.${n}(?![\\w$])`, "g")) ?? []).length]));
    expect(got).toEqual(COUNTS);
  });
});
