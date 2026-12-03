import { describe, it, expect, vi } from "vitest";
import {
  areHostile, areHostileForces, withRetaliation, recordAttack, forceIdOf, readForces,
  RETALIATIONS, normalizeRetaliation, retaliationFor, readGrudges, grudgeMatches, addGrudge,
} from "../scripts/force-hostility.mjs";

const M = "pf2e-dungeon-crawl";
const mk = (id, disposition, forceId) => ({
  id,
  token: { disposition, flags: forceId ? { [M]: { forceId } } : {} },
});
const forces = () => ({
  f1: { hostility: "all", hostileTo: [] },
  f2: { hostility: "players", hostileTo: [] },
  f3: { hostility: "players", hostileTo: [] },
});
const combatWith = (table) => ({ getFlag: (m, k) => (k === "forces" ? table : undefined), setFlag: vi.fn() });

describe("forceIdOf", () => {
  it("uses the token flag, else party/default by disposition", () => {
    expect(forceIdOf(mk("a", -1, "f2"))).toBe("f2");
    expect(forceIdOf(mk("a", 1))).toBe("party");
    expect(forceIdOf(mk("a", 0))).toBe("party");
    expect(forceIdOf(mk("a", -1))).toBe("default");
  });
});

describe("forceIdOf hardening (#1083 final review)", () => {
  it("a non-hostile token is party even if a stale forceId flag is present", () => {
    expect(forceIdOf(mk("fr", 1, "f1"))).toBe("party");
    expect(forceIdOf(mk("n", 0, "f1"))).toBe("party");
  });
  it("a friend carrying a force flag is not hostile to the party and not an ally of the force", () => {
    const c = combatWith(forces());
    const friend = mk("fr", 1, "f2");
    expect(areHostile(c, mk("p", 1), friend)).toBe(false);
    expect(areHostile(c, friend, mk("g", -1, "f2"))).toBe(true);
  });
});

describe("readForces / lookups hardening", () => {
  it("rejects arrays and non-objects", () => {
    expect(readForces({ getFlag: () => [] })).toBeNull();
    expect(readForces({ getFlag: () => "x" })).toBeNull();
    expect(readForces(combatWith(forces()))).not.toBeNull();
  });
  it("does not resolve inherited keys as forces", () => {
    const t = forces();
    // "constructor" must be treated as an unknown force (hostile to players), not Object's constructor
    expect(areHostileForces(t, "constructor", "toString")).toBe(false);
    expect(areHostileForces(t, "constructor", "party")).toBe(true);
    expect(withRetaliation(t, "f1", "constructor")).toBe(t);
  });
});

describe("areHostileForces", () => {
  it("party is hostile to every force; never to itself", () => {
    expect(areHostileForces(forces(), "party", "f1")).toBe(true);
    expect(areHostileForces(forces(), "f2", "party")).toBe(true);
    expect(areHostileForces(forces(), "party", "party")).toBe(false);
  });
  it("same force never hostile", () => {
    expect(areHostileForces(forces(), "f1", "f1")).toBe(false);
  });
  it("'all' is hostile to other forces both ways; players-vs-players indifferent", () => {
    expect(areHostileForces(forces(), "f1", "f2")).toBe(true);
    expect(areHostileForces(forces(), "f2", "f1")).toBe(true);
    expect(areHostileForces(forces(), "f2", "f3")).toBe(false);
  });
  it("retaliation edge makes players forces hostile", () => {
    const t = forces();
    t.f2.hostileTo = ["f3"];
    expect(areHostileForces(t, "f2", "f3")).toBe(true);
    expect(areHostileForces(t, "f3", "f2")).toBe(true);
  });
  it("unknown force id is treated as hostile to players", () => {
    expect(areHostileForces(forces(), "ghost", "party")).toBe(true);
  });
  it("null table = legacy (party vs hostile only)", () => {
    expect(areHostileForces(null, "party", "default")).toBe(true);
    expect(areHostileForces(null, "default", "default")).toBe(false);
  });
});

describe("areHostile (combatants)", () => {
  it("uses force ids from tokens and the combat table", () => {
    const c = combatWith(forces());
    expect(areHostile(c, mk("u", -1, "f1"), mk("g", -1, "f2"))).toBe(true);
    expect(areHostile(c, mk("g1", -1, "f2"), mk("g2", -1, "f2"))).toBe(false);
    expect(areHostile(c, mk("p", 1), mk("g", -1, "f2"))).toBe(true);
    expect(areHostile(c, mk("p", 1), mk("p", 1))).toBe(false);
  });
  it("legacy combat without a table matches old disposition rule", () => {
    const c = combatWith(undefined);
    expect(areHostile(c, mk("p", 1), mk("m", -1))).toBe(true);
    expect(areHostile(c, mk("m1", -1), mk("m2", -1))).toBe(false);
  });
});

describe("withRetaliation / recordAttack", () => {
  it("goblins (players) attacked by undead: goblins become hostile to undead force", () => {
    const next = withRetaliation(forces(), "f1", "f2");
    expect(next.f2.hostileTo).toContain("f1");
  });
  it("symmetric when the attacker force is players-mode", () => {
    const next = withRetaliation(forces(), "f3", "f2");
    expect(next.f3.hostileTo).toContain("f2");
    expect(next.f2.hostileTo).toContain("f3");
  });
  it("party attacking never records an edge; victim party and same-force are no-ops", () => {
    const t = forces();
    expect(withRetaliation(t, "party", "f2")).toEqual(t);
    expect(withRetaliation(t, "f2", "party")).toEqual(t);
    expect(withRetaliation(t, "f2", "f2")).toEqual(t);
    expect(withRetaliation(null, "f1", "f2")).toBeNull();
  });
  it("does not mutate its input", () => {
    const t = forces();
    withRetaliation(t, "f1", "f2");
    expect(t.f2.hostileTo).toEqual([]);
  });
  it("recordAttack writes the flag only when the table changed, and swallows errors", async () => {
    const c = combatWith(forces());
    await recordAttack(c, mk("u", -1, "f1"), mk("g", -1, "f2"));
    expect(c.setFlag).toHaveBeenCalledTimes(1);
    const c2 = combatWith(forces());
    await recordAttack(c2, mk("p", 1), mk("g", -1, "f2"));
    expect(c2.setFlag).not.toHaveBeenCalled();
    const c3 = combatWith(forces());
    c3.setFlag.mockRejectedValue(new Error("boom"));
    await expect(recordAttack(c3, mk("u", -1, "f1"), mk("g", -1, "f2"))).resolves.toBeUndefined();
  });
});

// ---- #1225: per-creature retaliation grudges ----
const mkT = (tokenId, forceId, disposition = -1) => ({
  id: `c-${tokenId}`,
  token: { id: tokenId, disposition, flags: forceId ? { [M]: { forceId } } : {} },
});
const ogre1 = mkT("ogre1", "f1");
const ogre2 = mkT("ogre2", "f1");
const gob1 = mkT("gob1", "f2");
const gob2 = mkT("gob2", "f2");
const gob3 = mkT("gob3", "f2");
const partyP = mkT("pc1", undefined, 1);
const grudgeCombat = (grudges, table = { f1: { hostility: "players", hostileTo: [] }, f2: { hostility: "players", hostileTo: [] } }) => ({
  getFlag: (m, k) => (k === "forces" ? table : k === "grudges" ? grudges : undefined),
  setFlag: vi.fn(),
});

describe("retaliation setting helpers (#1225)", () => {
  it("RETALIATIONS lists the three modes", () => {
    expect(RETALIATIONS).toEqual(["force", "attackerOnly", "victimOnly"]);
  });
  it("normalizeRetaliation keeps valid values and coerces the rest to force", () => {
    expect(normalizeRetaliation("victimOnly")).toBe("victimOnly");
    expect(normalizeRetaliation("attackerOnly")).toBe("attackerOnly");
    expect(normalizeRetaliation("bogus")).toBe("force");
    expect(normalizeRetaliation(undefined)).toBe("force");
  });
  it("retaliationFor reads the table, missing/unknown -> force", () => {
    const t = { f1: { retaliation: "victimOnly" }, f2: { retaliation: "nope" }, f3: {} };
    expect(retaliationFor(t, "f1")).toBe("victimOnly");
    expect(retaliationFor(t, "f2")).toBe("force");
    expect(retaliationFor(t, "f3")).toBe("force");
    expect(retaliationFor(t, "zz")).toBe("force");
    expect(retaliationFor(null, "f1")).toBe("force");
  });
});

describe("readGrudges (#1225)", () => {
  it("returns valid pairs and skips malformed entries", () => {
    const g = [["token:a", "token:b"], ["x"], "str", ["a", "b", "c"], [1, 2], null];
    expect(readGrudges(grudgeCombat(g))).toEqual([["token:a", "token:b"]]);
  });
  it("a missing or non-array flag reads as []", () => {
    expect(readGrudges(grudgeCombat(undefined))).toEqual([]);
    expect(readGrudges(grudgeCombat({ a: 1 }))).toEqual([]);
    expect(readGrudges(grudgeCombat("strings"))).toEqual([]);
    expect(readGrudges(null)).toEqual([]);
  });
});

describe("addGrudge (#1225)", () => {
  it("appends and de-duplicates order-insensitively", () => {
    const a = addGrudge([], "token:a", "token:b");
    expect(a).toEqual([["token:a", "token:b"]]);
    expect(addGrudge(a, "token:b", "token:a")).toBe(a);
    expect(addGrudge(a, "token:a", "token:b")).toBe(a);
    expect(addGrudge(a, "token:a", "token:c")).toHaveLength(2);
  });
});

describe("grudgeMatches (#1225)", () => {
  it("victimOnly: goblin 1 is hostile to the ogre; goblins 2 and 3 are not", () => {
    const g = [["token:ogre1", "token:gob1"]];
    expect(grudgeMatches(g, ogre1, gob1)).toBe(true);
    expect(grudgeMatches(g, gob1, ogre1)).toBe(true);
    expect(grudgeMatches(g, ogre1, gob2)).toBe(false);
    expect(grudgeMatches(g, gob3, ogre1)).toBe(false);
  });
  it("attackerOnly: every goblin vs that ogre, not the ogre's mates", () => {
    const g = [["token:ogre1", "force:f2"]];
    for (const gob of [gob1, gob2, gob3]) {
      expect(grudgeMatches(g, ogre1, gob)).toBe(true);
      expect(grudgeMatches(g, gob, ogre1)).toBe(true);
      expect(grudgeMatches(g, ogre2, gob)).toBe(false);
    }
  });
  it("never matches party or two members of one force", () => {
    expect(grudgeMatches([["token:pc1", "token:gob1"]], partyP, gob1)).toBe(false);
    expect(grudgeMatches([["token:gob1", "token:gob2"]], gob1, gob2)).toBe(false);
    expect(grudgeMatches([["force:f2", "force:f2"]], gob1, gob2)).toBe(false);
  });
  it("skips malformed pairs and handles empty/missing", () => {
    expect(grudgeMatches([["token:ogre1"], "x", null, ["token:ogre1", "token:gob1"]], ogre1, gob1)).toBe(true);
    expect(grudgeMatches([["token:ogre1"]], ogre1, gob1)).toBe(false);
    expect(grudgeMatches([], ogre1, gob1)).toBe(false);
    expect(grudgeMatches(undefined, ogre1, gob1)).toBe(false);
  });
});

describe("areHostile with grudges (#1225)", () => {
  it("without grudges two non-party forces stay indifferent", () => {
    expect(areHostile(grudgeCombat(undefined), ogre1, gob1)).toBe(false);
  });
  it("a victimOnly grudge makes only that pair hostile", () => {
    const c = grudgeCombat([["token:ogre1", "token:gob1"]]);
    expect(areHostile(c, ogre1, gob1)).toBe(true);
    expect(areHostile(c, gob1, ogre1)).toBe(true);
    expect(areHostile(c, ogre1, gob2)).toBe(false);
    expect(areHostile(c, ogre2, gob1)).toBe(false);
  });
  it("a malformed grudges flag does not break areHostile", () => {
    expect(areHostile(grudgeCombat({ x: 1 }), ogre1, gob1)).toBe(false);
    expect(areHostile(grudgeCombat(["a", ["x"], ["a", "b", "c"]]), ogre1, gob1)).toBe(false);
  });
  it("existing force-level rules still win first", () => {
    const c = grudgeCombat([], { f1: { hostility: "all", hostileTo: [] }, f2: { hostility: "players", hostileTo: [] } });
    expect(areHostile(c, ogre1, gob1)).toBe(true);
  });
});

describe("recordAttack per victim-force retaliation (#1225)", () => {
  const table = (f2ret, extra = {}) => ({
    f1: { hostility: "players", hostileTo: [], retaliation: "force" },
    f2: { hostility: "players", hostileTo: [], ...(f2ret ? { retaliation: f2ret } : {}) },
    ...extra,
  });
  const live = (t, g) => {
    const flags = { forces: t, ...(g ? { grudges: g } : {}) };
    return {
      flags,
      getFlag: (m, k) => flags[k],
      setFlag: vi.fn(async (m, k, v) => { flags[k] = v; }),
    };
  };

  it("victimOnly writes a token/token pair and leaves the forces table alone", async () => {
    const c = live(table("victimOnly"));
    const before = structuredClone(c.flags.forces);
    await recordAttack(c, ogre1, gob1);
    expect(c.flags.grudges).toEqual([["token:ogre1", "token:gob1"]]);
    expect(c.flags.forces).toEqual(before);
    expect(c.setFlag).toHaveBeenCalledTimes(1);
    expect(c.setFlag).toHaveBeenCalledWith(M, "grudges", expect.anything());
  });
  it("attackerOnly writes a token/force pair and leaves the forces table alone", async () => {
    const c = live(table("attackerOnly"));
    const before = structuredClone(c.flags.forces);
    await recordAttack(c, ogre1, gob1);
    expect(c.flags.grudges).toEqual([["token:ogre1", "force:f2"]]);
    expect(c.flags.forces).toEqual(before);
  });
  it("force mode is identical to today (forces flag only, deep-equal, no grudges)", async () => {
    const c = live(table("force"));
    await recordAttack(c, ogre1, gob1);
    expect(c.flags.forces).toEqual(withRetaliation(table("force"), "f1", "f2"));
    expect(c.flags.grudges).toBeUndefined();
    expect(c.setFlag).toHaveBeenCalledTimes(1);
    expect(c.setFlag).toHaveBeenCalledWith(M, "forces", expect.anything());
  });
  it("a table entry without retaliation behaves as force", async () => {
    const c = live(table(undefined));
    await recordAttack(c, ogre1, gob1);
    expect(c.flags.forces).toEqual(withRetaliation(table(undefined), "f1", "f2"));
    expect(c.flags.grudges).toBeUndefined();
  });
  it("de-duplicates a repeat attack and the reverse-order pair", async () => {
    const c = live(table("victimOnly"));
    await recordAttack(c, ogre1, gob1);
    await recordAttack(c, ogre1, gob1);
    expect(c.setFlag).toHaveBeenCalledTimes(1);
    const c2 = live(table("victimOnly"), [["token:gob1", "token:ogre1"]]);
    await recordAttack(c2, ogre1, gob1);
    expect(c2.setFlag).not.toHaveBeenCalled();
  });
  it("a second victim adds a second pair; goblin 1 only hostile to ogre afterwards", async () => {
    const c = live(table("victimOnly"));
    await recordAttack(c, ogre1, gob1);
    expect(areHostile(c, ogre1, gob2)).toBe(false);
    await recordAttack(c, ogre1, gob2);
    expect(c.flags.grudges).toEqual([["token:ogre1", "token:gob1"], ["token:ogre1", "token:gob2"]]);
    expect(areHostile(c, ogre1, gob2)).toBe(true);
    expect(areHostile(c, ogre1, gob3)).toBe(false);
  });
  it("party, same-force, unknown-force and missing-token-id attacks write nothing", async () => {
    const c = live(table("victimOnly"));
    await recordAttack(c, partyP, gob1);
    await recordAttack(c, ogre1, partyP);
    await recordAttack(c, gob1, gob2);
    await recordAttack(c, ogre1, mkT("x", "ghost"));
    await recordAttack(c, { id: "n", token: { disposition: -1, flags: { [M]: { forceId: "f1" } } } }, gob1);
    await recordAttack(c, ogre1, { id: "n2", token: { disposition: -1, flags: { [M]: { forceId: "f2" } } } });
    expect(c.setFlag).not.toHaveBeenCalled();
  });
  it("an all-mode attacker writes nothing and does not throw", async () => {
    const c = live(table("victimOnly", { f1: { hostility: "all", hostileTo: [] } }));
    await expect(recordAttack(c, ogre1, gob1)).resolves.toBeUndefined();
    expect(c.setFlag).not.toHaveBeenCalled();
  });
  it("a setFlag rejection is logged and swallowed", async () => {
    const c = live(table("victimOnly"));
    c.setFlag.mockRejectedValue(new Error("boom"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(recordAttack(c, ogre1, gob1)).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
  it("no forces table (legacy) writes nothing", async () => {
    const c = live(null);
    await recordAttack(c, ogre1, gob1);
    expect(c.setFlag).not.toHaveBeenCalled();
  });
});
