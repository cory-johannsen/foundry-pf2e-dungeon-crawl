import { describe, it, expect, vi } from "vitest";
import { setForceAllied, handleCombatantCreatedForAlliedForce } from "../scripts/force-allied.mjs";

const M = "pf2e-dungeon-crawl";

function token(id, disposition, forceId, { throws = false, log } = {}) {
  const t = {
    id,
    disposition,
    flags: forceId ? { [M]: { forceId } } : {},
    update: vi.fn(async (data) => {
      if (throws) throw new Error("gone");
      log?.push(`token:${id}`);
      Object.assign(t, data);
    }),
    // PF2e derives token.disposition from actor.system.details.alliance (pf2e.mjs
    // TokenDocumentPF2e.prepareBaseData), so a flip must write the alliance too.
    actor: {
      alliance: disposition > 0 ? "party" : disposition < 0 ? "opposition" : null,
      update: vi.fn(async (data) => {
        if (throws) throw new Error("gone");
        log?.push(`actor:${id}`);
        t.actor.alliance = data["system.details.alliance"];
      }),
    },
  };
  return t;
}
const comb = (t, combat) => ({ id: `c-${t?.id}`, token: t, parent: combat });

// Emulates Foundry's merging Document#setFlag (mergeObject with performDeletions, #1444).
function mergeFlag(stored, update) {
  const out = structuredClone(stored ?? {});
  for (const [k, v] of Object.entries(update)) {
    if (k.startsWith("-=")) delete out[k.slice(2)];
    else if (v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k])) out[k] = mergeFlag(out[k], v);
    else out[k] = structuredClone(v);
  }
  return out;
}

function mkCombat(table, tokens, log = []) {
  const combat = {
    flags: { [M]: { forces: table } },
    getFlag: (m, k) => combat.flags[M]?.[k],
    setFlag: vi.fn(async (m, k, v) => {
      log.push("table");
      combat.flags[M][k] = mergeFlag(combat.flags[M][k], v);
    }),
    combatants: [],
  };
  combat.combatants = tokens.map((t) => comb(t, combat));
  return combat;
}
const table = () => ({
  party: { hostility: "players", hostileTo: [] },
  g: { hostility: "players", hostileTo: [], retaliation: "force" },
  h: { hostility: "all", hostileTo: [] },
});
const gm = { isActiveGm: () => true };

describe("setForceAllied (#1443)", () => {
  it("flips every flagged token incl. a minion, keeps the flag, records originals", async () => {
    const a = token("a", -1, "g");
    const b = token("b", 0, "g");
    const minion = token("m", -1, "g");
    const other = token("o", -1, "h");
    const combat = mkCombat(table(), [a, b, minion, other]);
    const r = await setForceAllied(combat, "g", true, gm);
    expect(r.ok).toBe(true);
    expect(r.flipped.sort()).toEqual(["a", "b", "m"]);
    expect([a, b, minion].map((t) => t.disposition)).toEqual([1, 1, 1]);
    expect(other.disposition).toBe(-1);
    expect(a.flags[M].forceId).toBe("g");
    expect([a, b, minion].map((t) => t.actor.alliance)).toEqual(["party", "party", "party"]);
    expect(other.actor.alliance).toBe("opposition");
    const g = combat.getFlag(M, "forces").g;
    expect(g.allied).toBe(true);
    expect(g.flipped).toEqual({ a: -1, b: 0, m: -1 });
    expect(g.retaliation).toBe("force");
  });

  it("clearing restores each token to its original disposition (neutral stays neutral)", async () => {
    const a = token("a", -1, "g");
    const b = token("b", 0, "g");
    const combat = mkCombat(table(), [a, b]);
    await setForceAllied(combat, "g", true, gm);
    const r = await setForceAllied(combat, "g", false, gm);
    expect(r.ok).toBe(true);
    expect(a.disposition).toBe(-1);
    expect(b.disposition).toBe(0);
    expect(a.actor.alliance).toBe("opposition");
    expect(b.actor.alliance).toBeNull();
    expect(combat.getFlag(M, "forces")).toEqual(table());
  });

  it("clearing leaves tokens that were never flipped alone", async () => {
    const a = token("a", -1, "g");
    const combat = mkCombat(table(), [a]);
    await setForceAllied(combat, "g", true, gm);
    const late = token("late", -1, "g");
    combat.combatants.push(comb(late, combat));
    await setForceAllied(combat, "g", false, gm);
    expect(late.update).not.toHaveBeenCalled();
  });

  it("writes the table before the tokens when allying", async () => {
    const log = [];
    const a = token("a", -1, "g", { log });
    const combat = mkCombat(table(), [a], log);
    await setForceAllied(combat, "g", true, gm);
    expect(log).toEqual(["table", "actor:a", "token:a"]);
  });

  it("restores tokens before clearing the table when un-allying", async () => {
    const log = [];
    const a = token("a", -1, "g", { log });
    const combat = mkCombat(table(), [a], log);
    await setForceAllied(combat, "g", true, gm);
    log.length = 0;
    await setForceAllied(combat, "g", false, gm);
    expect(log).toEqual(["actor:a", "token:a", "table"]);
  });

  it("skips a throwing or missing token but still writes the table", async () => {
    const bad = token("bad", -1, "g", { throws: true });
    const ok = token("ok", -1, "g");
    const combat = mkCombat(table(), [bad, ok]);
    combat.combatants.push({ id: "c-x", token: null, parent: combat });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await setForceAllied(combat, "g", true, gm);
    err.mockRestore();
    expect(r.ok).toBe(true);
    expect(ok.disposition).toBe(1);
    expect(combat.getFlag(M, "forces").g.allied).toBe(true);
  });

  it("is idempotent", async () => {
    const a = token("a", -1, "g");
    const combat = mkCombat(table(), [a]);
    await setForceAllied(combat, "g", true, gm);
    const writes = combat.setFlag.mock.calls.length;
    const r = await setForceAllied(combat, "g", true, gm);
    expect(r.ok).toBe(true);
    expect(r.flipped).toEqual([]);
    expect(a.update).toHaveBeenCalledTimes(1);
    expect(combat.setFlag.mock.calls.length).toBe(writes);
    expect(combat.getFlag(M, "forces").g.flipped).toEqual({ a: -1 });
  });

  it("refuses for a non-GM client, no table, the party force and an unknown force", async () => {
    const a = token("a", -1, "g");
    const combat = mkCombat(table(), [a]);
    expect(await setForceAllied(combat, "g", true, { isActiveGm: () => false })).toMatchObject({ ok: false, reason: "not-gm" });
    expect(a.update).not.toHaveBeenCalled();
    expect(await setForceAllied(mkCombat(null, [a]), "g", true, gm)).toMatchObject({ ok: false, reason: "no-table" });
    expect(await setForceAllied(combat, "party", true, gm)).toMatchObject({ ok: false });
    expect(await setForceAllied(combat, "zzz", true, gm)).toMatchObject({ ok: false });
  });

  it("reports write-failed and flips nothing when the table write throws", async () => {
    const a = token("a", -1, "g");
    const combat = mkCombat(table(), [a]);
    combat.setFlag = vi.fn(async () => {
      throw new Error("nope");
    });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await setForceAllied(combat, "g", true, gm);
    err.mockRestore();
    expect(r).toMatchObject({ ok: false, reason: "write-failed" });
    expect(a.update).not.toHaveBeenCalled();
  });
});

describe("handleCombatantCreatedForAlliedForce (#1443)", () => {
  const alliedCombat = (tokens = []) => {
    const t = table();
    t.g.allied = true;
    t.g.flipped = { a: -1 };
    return mkCombat(t, tokens);
  };

  it("flips a flagged late joiner and records it", async () => {
    const combat = alliedCombat();
    const late = token("late", -1, "g");
    await handleCombatantCreatedForAlliedForce(comb(late, combat), gm);
    expect(late.disposition).toBe(1);
    expect(late.actor.alliance).toBe("party");
    expect(combat.getFlag(M, "forces").g.flipped).toEqual({ a: -1, late: -1 });
  });

  it("leaves a joiner without the flag (a summon) untouched", async () => {
    const combat = alliedCombat();
    const summon = token("s", -1);
    await handleCombatantCreatedForAlliedForce(comb(summon, combat), gm);
    expect(summon.update).not.toHaveBeenCalled();
    expect(combat.setFlag).not.toHaveBeenCalled();
  });

  it("ignores a joiner of a non-allied force, an already-friendly token and non-GM clients", async () => {
    const combat = alliedCombat();
    const h = token("h1", -1, "h");
    await handleCombatantCreatedForAlliedForce(comb(h, combat), gm);
    expect(h.update).not.toHaveBeenCalled();
    const friendly = token("f", 1, "g");
    await handleCombatantCreatedForAlliedForce(comb(friendly, combat), gm);
    expect(friendly.update).not.toHaveBeenCalled();
    const late = token("late", -1, "g");
    await handleCombatantCreatedForAlliedForce(comb(late, combat), { isActiveGm: () => false });
    expect(late.update).not.toHaveBeenCalled();
  });

  it("does not throw when the combat has no table or the combatant has no token", async () => {
    const combat = mkCombat(null, []);
    await expect(handleCombatantCreatedForAlliedForce(comb(token("x", -1, "g"), combat), gm)).resolves.toBeUndefined();
    await expect(handleCombatantCreatedForAlliedForce({ id: "c", token: null, parent: combat }, gm)).resolves.toBeUndefined();
    await expect(handleCombatantCreatedForAlliedForce(null, gm)).resolves.toBeUndefined();
  });

  it("serializes simultaneous joiners so none is lost from `flipped`", async () => {
    const combat = alliedCombat();
    const l1 = token("l1", -1, "g");
    const l2 = token("l2", -1, "g");
    await Promise.all([
      handleCombatantCreatedForAlliedForce(comb(l1, combat), gm),
      handleCombatantCreatedForAlliedForce(comb(l2, combat), gm),
    ]);
    expect(combat.getFlag(M, "forces").g.flipped).toEqual({ a: -1, l1: -1, l2: -1 });
  });
});

import { readFileSync } from "node:fs";
describe("module.mjs wiring (#1443)", () => {
  it("registers the late-joiner hook", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/import \{ handleCombatantCreatedForAlliedForce \} from "\.\/force-allied\.mjs"/);
    expect(src).toMatch(/Hooks\.on\("createCombatant",[^\n]*handleCombatantCreatedForAlliedForce/);
  });
});
