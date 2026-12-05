import { describe, it, expect, vi } from "vitest";
import {
  areHostile, areHostileForces, withRetaliation, recordAttack, forceIdOf, readForces,
  isPeaceLocked, RETALIATIONS, normalizeRetaliation, retaliationFor, readGrudges, grudgeMatches, addGrudge,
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

// ---- #1224: GM hostility edit helpers --------------------------------------
import {
  applyHostilityEdit, isPairLocked, listNonPartyForces, describeHostilityChanges, canEditForceHostility,
} from "../scripts/force-hostility.mjs";

describe("#1224 applyHostilityEdit", () => {
  const base = () => ({
    undead: { hostility: "all", hostileTo: [] },
    gob: { hostility: "players", hostileTo: [] },
    ban: { hostility: "players", hostileTo: [] },
  });

  it("flips modes; ignores invalid values and unknown ids", () => {
    const { forces, changes } = applyHostilityEdit(base(), { modes: { undead: "players", gob: "bogus", nope: "all" } });
    expect(forces.undead.hostility).toBe("players");
    expect(forces.gob.hostility).toBe("players");
    expect(forces).not.toHaveProperty("nope");
    expect(changes).toEqual([{ kind: "mode", id: "undead", mode: "players" }]);
  });

  it("adds a pair symmetrically and removes it in both directions", () => {
    const added = applyHostilityEdit(base(), { pairs: [{ a: "gob", b: "ban", hostile: true }] });
    expect(added.forces.gob.hostileTo).toEqual(["ban"]);
    expect(added.forces.ban.hostileTo).toEqual(["gob"]);
    expect(areHostileForces(added.forces, "gob", "ban")).toBe(true);
    const removed = applyHostilityEdit(added.forces, { pairs: [{ a: "ban", b: "gob", hostile: false }] });
    expect(removed.forces.gob.hostileTo).toEqual([]);
    expect(removed.forces.ban.hostileTo).toEqual([]);
    expect(areHostileForces(removed.forces, "gob", "ban")).toBe(false);
    expect(removed.changes).toEqual([{ kind: "pair", a: "ban", b: "gob", hostile: false }]);
  });

  it("undoes a one-directional retaliation pairing", () => {
    const f = base();
    f.gob.hostileTo = ["ban"];
    const { forces } = applyHostilityEdit(f, { pairs: [{ a: "gob", b: "ban", hostile: false }] });
    expect(areHostileForces(forces, "gob", "ban")).toBe(false);
  });

  it("reports a pair with an `all` force as locked and leaves it unchanged", () => {
    const { forces, changes } = applyHostilityEdit(base(), { pairs: [{ a: "undead", b: "gob", hostile: false }] });
    expect(forces).toEqual(base());
    expect(changes).toEqual([{ kind: "locked", a: "undead", b: "gob" }]);
  });

  it("locks a pair when a force is switched to all in the same edit", () => {
    const { forces, changes } = applyHostilityEdit(base(), {
      modes: { gob: "all" }, pairs: [{ a: "gob", b: "ban", hostile: true }],
    });
    expect(forces.gob.hostility).toBe("all");
    expect(forces.gob.hostileTo).toEqual([]);
    expect(changes).toContainEqual({ kind: "locked", a: "gob", b: "ban" });
  });

  it("unlocks a pair when the all force is switched to players in the same edit", () => {
    const { forces } = applyHostilityEdit(base(), {
      modes: { undead: "players" }, pairs: [{ a: "undead", b: "gob", hostile: true }],
    });
    expect(areHostileForces(forces, "undead", "gob")).toBe(true);
  });

  it("ignores party, self and unknown pairs; a no-op edit emits no change", () => {
    const { forces, changes } = applyHostilityEdit(base(), {
      pairs: [{ a: "party", b: "gob", hostile: true }, { a: "gob", b: "gob", hostile: true }, { a: "gob", b: "zzz", hostile: true }, { a: "gob", b: "ban", hostile: false }],
    });
    expect(forces).toEqual(base());
    expect(changes).toEqual([]);
  });

  it("normalizes hostileTo, preserves extra fields, never mutates the input", () => {
    const f = base();
    f.gob = { hostility: "players", hostileTo: ["ban", "ban", "gob", "ghost"], retaliation: "attackerOnly" };
    const frozen = structuredClone(f);
    const { forces } = applyHostilityEdit(f, { modes: { ban: "all" } });
    expect(f).toEqual(frozen);
    expect(forces.gob.hostileTo).toEqual(["ban"]);
    expect(forces.gob.retaliation).toBe("attackerOnly");
  });

  it("merges with a concurrent retaliation pairing already in the table", () => {
    const live = base();
    live.gob.hostileTo = ["ban"];
    live.ban.hostileTo = ["gob"];
    const { forces } = applyHostilityEdit(live, { modes: { undead: "players" } });
    expect(forces.gob.hostileTo).toEqual(["ban"]);
    expect(forces.ban.hostileTo).toEqual(["gob"]);
  });

  it("is a no-op on a malformed or missing table", () => {
    for (const bad of [null, undefined, [], "x", 3]) {
      expect(applyHostilityEdit(bad, { modes: { a: "all" }, pairs: [{ a: "a", b: "b", hostile: true }] })).toEqual({ forces: bad, changes: [] });
    }
    expect(() => applyHostilityEdit(base(), null)).not.toThrow();
    expect(() => applyHostilityEdit(base(), { modes: null, pairs: "x" })).not.toThrow();
  });

  it("areHostile reflects an edit immediately (peace, mode flip)", () => {
    const f = base();
    f.gob.hostileTo = ["ban"];
    const a = mk("a", -1, "gob");
    const b = mk("b", -1, "ban");
    expect(areHostile(combatWith(f), a, b)).toBe(true);
    const peace = applyHostilityEdit(f, { pairs: [{ a: "gob", b: "ban", hostile: false }] }).forces;
    expect(areHostile(combatWith(peace), a, b)).toBe(false);
    const flipped = applyHostilityEdit(peace, { modes: { ban: "all" } }).forces;
    expect(areHostile(combatWith(flipped), a, b)).toBe(true);
  });
});

describe("#1224 retaliation and grudges survive an edit", () => {
  it("keeps each force's retaliation field", () => {
    const f = {
      a: { hostility: "players", hostileTo: [], retaliation: "victimOnly" },
      b: { hostility: "players", hostileTo: ["a"], retaliation: "attackerOnly" },
    };
    const { forces } = applyHostilityEdit(f, { pairs: [{ a: "a", b: "b", hostile: false }], modes: { a: "all" } });
    expect(forces.a.retaliation).toBe("victimOnly");
    expect(forces.b.retaliation).toBe("attackerOnly");
    expect(retaliationFor(forces, "b")).toBe("attackerOnly");
  });

  it("a grudge still makes a pair hostile after the pair is set to peace (grudges are a separate flag)", () => {
    const f = { a: { hostility: "players", hostileTo: ["b"] }, b: { hostility: "players", hostileTo: ["a"] } };
    const peace = applyHostilityEdit(f, { pairs: [{ a: "a", b: "b", hostile: false }] }).forces;
    const x = { ...mk("x", -1, "a"), token: { id: "tx", disposition: -1, flags: { [M]: { forceId: "a" } } } };
    const y = { ...mk("y", -1, "b"), token: { id: "ty", disposition: -1, flags: { [M]: { forceId: "b" } } } };
    const grudges = [["token:tx", "token:ty"]];
    const combat = { getFlag: (m, k) => (k === "forces" ? peace : k === "grudges" ? grudges : undefined) };
    expect(areHostile(combat, x, y)).toBe(true);
    expect(grudges).toEqual([["token:tx", "token:ty"]]);
  });
});

describe("#1224 isPairLocked / listNonPartyForces", () => {
  it("is locked when either force is all", () => {
    const t = (a, b) => ({ a: { hostility: a, hostileTo: [] }, b: { hostility: b, hostileTo: [] } });
    expect(isPairLocked(t("players", "players"), "a", "b")).toBe(false);
    expect(isPairLocked(t("all", "players"), "a", "b")).toBe(true);
    expect(isPairLocked(t("players", "all"), "a", "b")).toBe(true);
    expect(isPairLocked(t("all", "all"), "a", "b")).toBe(true);
  });
  it("lists non-party forces only", () => {
    expect(listNonPartyForces({ party: {}, a: {}, b: {} })).toEqual(["a", "b"]);
    expect(listNonPartyForces(null)).toEqual([]);
    expect(listNonPartyForces([1])).toEqual([]);
  });
});

describe("#1224 describeHostilityChanges", () => {
  const nameOf = (id) => ({ u: "Undead", g: "Goblins", b: "Bandits" })[id] ?? id;
  it("renders modes, pairs and skipped locks", () => {
    expect(describeHostilityChanges([
      { kind: "mode", id: "u", mode: "players" },
      { kind: "pair", a: "g", b: "b", hostile: true },
      { kind: "pair", a: "g", b: "u", hostile: false },
      { kind: "locked", a: "u", b: "b" },
    ], nameOf)).toBe("Undead -> Party only; Goblins-Bandits now hostile; Goblins-Undead now at peace; skipped (locked): Undead-Bandits");
  });
  it("renders everyone mode and empty list", () => {
    expect(describeHostilityChanges([{ kind: "mode", id: "g", mode: "all" }], nameOf)).toBe("Goblins -> Everyone");
    expect(describeHostilityChanges([], nameOf)).toBe("");
  });
});

describe("#1224 canEditForceHostility", () => {
  const two = { a: { hostility: "players", hostileTo: [] }, b: { hostility: "players", hostileTo: [] } };
  it("needs a GM, a table and a non-party force (#1443: one is enough for the allied control)", () => {
    expect(canEditForceHostility(combatWith(two), { isGM: true })).toBe(true);
    expect(canEditForceHostility(combatWith(two), { isGM: false })).toBe(false);
    expect(canEditForceHostility(combatWith(two), null)).toBe(false);
    expect(canEditForceHostility(combatWith(null), { isGM: true })).toBe(false);
    expect(canEditForceHostility(combatWith({ a: two.a }), { isGM: true })).toBe(true);
    expect(canEditForceHostility(combatWith({ a: two.a, party: {} }), { isGM: true })).toBe(true);
    expect(canEditForceHostility(combatWith({ party: {} }), { isGM: true })).toBe(false);
    expect(canEditForceHostility(combatWith({}), { isGM: true })).toBe(false);
    expect(canEditForceHostility(null, { isGM: true })).toBe(false);
  });
});

// ---- #1443: allied-with-the-party force state --------------------------------
import { rawForceIdOf, isAlliedForce, isAlliedForceCombatant, applyAlliedEdit } from "../scripts/force-hostility.mjs";

describe("#1443 rawForceIdOf", () => {
  it("returns the flag regardless of disposition; forceIdOf stays party for a friendly token", () => {
    const friendly = mk("a", 1, "g");
    expect(rawForceIdOf(friendly)).toBe("g");
    expect(forceIdOf(friendly)).toBe("party");
    expect(rawForceIdOf(mk("b", -1, "g"))).toBe("g");
    expect(rawForceIdOf(mk("c", 0, "g"))).toBe("g");
  });
  it("accepts a token (not a combatant) and getFlag", () => {
    expect(rawForceIdOf({ getFlag: (m, k) => (k === "forceId" ? "h" : undefined) })).toBe("h");
    expect(rawForceIdOf({ disposition: 1, flags: { [M]: { forceId: "k" } } })).toBe("k");
  });
  it("is null without a flag or token", () => {
    expect(rawForceIdOf(mk("a", -1))).toBeNull();
    expect(rawForceIdOf(null)).toBeNull();
    expect(rawForceIdOf({})).toBeNull();
  });
});

describe("#1443 isAlliedForce / isAlliedForceCombatant", () => {
  const table = () => ({
    party: { hostility: "players", hostileTo: [] },
    g: { hostility: "players", hostileTo: [], allied: true, flipped: { t1: -1, t2: 0 } },
    h: { hostility: "players", hostileTo: [] },
  });
  it("isAlliedForce needs an existing non-party entry with allied === true", () => {
    expect(isAlliedForce(table(), "g")).toBe(true);
    expect(isAlliedForce(table(), "h")).toBe(false);
    expect(isAlliedForce(table(), "nope")).toBe(false);
    expect(isAlliedForce({ party: { allied: true } }, "party")).toBe(false);
    expect(isAlliedForce(null, "g")).toBe(false);
    expect(isAlliedForce({ g: { allied: "yes" } }, "g")).toBe(false);
  });
  it("isAlliedForceCombatant matches by flipped token id", () => {
    const c = { id: "c1", token: { id: "t2", disposition: 1 } };
    expect(isAlliedForceCombatant(table(), c)).toBe(true);
    expect(isAlliedForceCombatant(table(), { id: "c2", token: { id: "zz", disposition: 1 } })).toBe(false);
  });
  it("isAlliedForceCombatant matches by forceId flag on an allied force", () => {
    expect(isAlliedForceCombatant(table(), mk("n", 1, "g"))).toBe(true);
    expect(isAlliedForceCombatant(table(), mk("n", -1, "h"))).toBe(false);
    expect(isAlliedForceCombatant(table(), mk("n", 1))).toBe(false);
    expect(isAlliedForceCombatant(null, mk("n", 1, "g"))).toBe(false);
  });
});

describe("#1443 applyAlliedEdit", () => {
  const base = () => ({
    party: { hostility: "players", hostileTo: [] },
    g: { hostility: "players", hostileTo: ["h"], retaliation: "attackerOnly" },
    h: { hostility: "all", hostileTo: ["g"] },
  });
  it("sets allied + flipped without mutating, preserving other fields", () => {
    const t = base();
    const snapshot = structuredClone(t);
    const { forces, changed } = applyAlliedEdit(t, "g", true, { t1: -1 });
    expect(t).toEqual(snapshot);
    expect(changed).toBe(true);
    expect(forces.g).toEqual({ ...snapshot.g, allied: true, flipped: { t1: -1 } });
    expect(forces.h).toEqual(snapshot.h);
  });
  it("set then clear round-trips to the original table", () => {
    const t = base();
    const on = applyAlliedEdit(t, "g", true, { t1: -1, t2: 0 }).forces;
    const off = applyAlliedEdit(on, "g", false, {});
    expect(off.changed).toBe(true);
    expect(off.forces).toEqual(t);
  });
  it("merges a later flippedMap over the existing one", () => {
    const on = applyAlliedEdit(base(), "g", true, { t1: -1 }).forces;
    const more = applyAlliedEdit(on, "g", true, { t2: 0 });
    expect(more.changed).toBe(true);
    expect(more.forces.g.flipped).toEqual({ t1: -1, t2: 0 });
  });
  it("is a no-op for party, unknown ids, repeats and malformed tables", () => {
    const t = base();
    expect(applyAlliedEdit(t, "party", true, {})).toEqual({ forces: t, changed: false });
    expect(applyAlliedEdit(t, "zzz", true, {})).toEqual({ forces: t, changed: false });
    expect(applyAlliedEdit(t, "g", false, {})).toEqual({ forces: t, changed: false });
    const on = applyAlliedEdit(t, "g", true, { t1: -1 }).forces;
    expect(applyAlliedEdit(on, "g", true, { t1: -1 }).changed).toBe(false);
    expect(applyAlliedEdit(null, "g", true, {})).toEqual({ forces: null, changed: false });
    expect(applyAlliedEdit([], "g", true, {}).changed).toBe(false);
  });
});

describe("#1443 describeHostilityChanges allied", () => {
  const nameOf = (id) => ({ g: "Goblins" })[id] ?? id;
  it("renders allied and no-longer-allied with default and custom labels", () => {
    expect(describeHostilityChanges([{ kind: "allied", id: "g", allied: true }], nameOf)).toBe("Goblins allied with the party");
    expect(describeHostilityChanges([{ kind: "allied", id: "g", allied: false }], nameOf)).toBe("Goblins no longer allied");
    expect(describeHostilityChanges([{ kind: "allied", id: "g", allied: true }], nameOf, { allied: "ALLY" })).toBe("Goblins ALLY");
  });
});

describe("#1444 isPeaceLocked and its consumers", () => {
  const T = (extra = {}) => ({
    f1: { hostility: "players", hostileTo: [], peaceWith: ["f2"] },
    f2: { hostility: "players", hostileTo: [], peaceWith: ["f1"] },
    f3: { hostility: "players", hostileTo: [] },
    ...extra,
  });
  const og = { id: "og", token: { id: "og", disposition: -1, flags: { [M]: { forceId: "f1" } } } };
  const gb = { id: "gb", token: { id: "gb", disposition: -1, flags: { [M]: { forceId: "f2" } } } };
  const cb = { id: "cb", token: { id: "cb", disposition: -1, flags: { [M]: { forceId: "f3" } } } };
  const live = (t, g) => {
    const flags = { forces: t, ...(g ? { grudges: g } : {}) };
    return { flags, getFlag: (m, k) => flags[k], setFlag: vi.fn(async (m, k, v) => { flags[k] = v; }) };
  };

  it("is true from either side alone", () => {
    expect(isPeaceLocked(T(), "f1", "f2")).toBe(true);
    const one = T(); delete one.f2.peaceWith;
    expect(isPeaceLocked(one, "f1", "f2")).toBe(true);
    expect(isPeaceLocked(one, "f2", "f1")).toBe(true);
  });
  it("is false for same id, party, unknown, null and malformed", () => {
    expect(isPeaceLocked(T(), "f1", "f1")).toBe(false);
    expect(isPeaceLocked(T({ party: { peaceWith: ["f1"] } }), "party", "f1")).toBe(false);
    expect(isPeaceLocked(T(), "f1", "ghost")).toBe(false);
    expect(isPeaceLocked(null, "f1", "f2")).toBe(false);
    expect(isPeaceLocked(undefined, "f1", "f2")).toBe(false);
    const bad = T(); bad.f1.peaceWith = "f2"; bad.f2.peaceWith = { f1: true };
    expect(isPeaceLocked(bad, "f1", "f2")).toBe(false);
  });
  it("is inert for an all force or an allied force and returns when the blocker clears", () => {
    const all = T(); all.f1.hostility = "all";
    expect(isPeaceLocked(all, "f1", "f2")).toBe(false);
    all.f1.hostility = "players";
    expect(isPeaceLocked(all, "f1", "f2")).toBe(true);
    const al = T(); al.f2.allied = true;
    expect(isPeaceLocked(al, "f1", "f2")).toBe(false);
    delete al.f2.allied;
    expect(isPeaceLocked(al, "f1", "f2")).toBe(true);
  });
  it("areHostileForces ignores hostileTo edges while locked", () => {
    const t = T(); t.f1.hostileTo = ["f2"]; t.f2.hostileTo = ["f1"];
    expect(areHostileForces(t, "f1", "f2")).toBe(false);
    expect(areHostileForces(t, "f2", "f1")).toBe(false);
    t.f1.hostileTo = ["f3"]; t.f3.hostileTo = ["f1"];
    expect(areHostileForces(t, "f1", "f3")).toBe(true);
    const unlocked = T(); unlocked.f1.peaceWith = []; unlocked.f2.peaceWith = [];
    unlocked.f1.hostileTo = ["f2"];
    expect(areHostileForces(unlocked, "f1", "f2")).toBe(true);
  });
  it("areHostile ignores a stored grudge while locked and honors it again after unlock", () => {
    const g = [["token:og", "token:gb"]];
    const c = live(T(), g);
    expect(areHostile(c, og, gb)).toBe(false);
    expect(areHostile(c, gb, og)).toBe(false);
    const t = T(); t.f1.peaceWith = []; t.f2.peaceWith = [];
    expect(areHostile(live(t, g), og, gb)).toBe(true);
    expect(areHostile(live(T(), [["token:og", "token:cb"]]), og, cb)).toBe(true);
  });
  for (const mode of ["force", "attackerOnly", "victimOnly"]) {
    it(`recordAttack records nothing on a locked pair (${mode}, both directions)`, async () => {
      const t = T(); t.f1.retaliation = mode; t.f2.retaliation = mode;
      const c = live(t);
      await recordAttack(c, og, gb);
      await recordAttack(c, gb, og);
      expect(c.setFlag).not.toHaveBeenCalled();
    });
    it(`recordAttack still records an unlocked pair (${mode})`, async () => {
      const t = T(); t.f1.retaliation = mode; t.f3.retaliation = mode;
      const c = live(t);
      await recordAttack(c, og, cb);
      expect(c.setFlag).toHaveBeenCalled();
    });
  }
});

describe("#1444 lock/unlock in applyHostilityEdit", () => {
  const base = () => ({
    undead: { hostility: "all", hostileTo: [] },
    gob: { hostility: "players", hostileTo: [], retaliation: "attackerOnly" },
    ban: { hostility: "players", hostileTo: [] },
    orc: { hostility: "players", hostileTo: [] },
  });
  const lockGB = () => applyHostilityEdit(base(), { locks: [{ a: "gob", b: "ban", locked: true }] });

  it("lock writes peaceWith on both entries and preserves other fields", () => {
    const { forces, changes } = lockGB();
    expect(forces.gob.peaceWith).toEqual(["ban"]);
    expect(forces.ban.peaceWith).toEqual(["gob"]);
    expect(forces.gob.retaliation).toBe("attackerOnly");
    expect(forces.gob.hostileTo).toEqual([]);
    expect(changes).toEqual([{ kind: "lock", a: "gob", b: "ban", locked: true }]);
  });
  it("lock then unlock round-trips deep-equal and never mutates the input", () => {
    const orig = base();
    const frozen = structuredClone(orig);
    const locked = applyHostilityEdit(orig, { locks: [{ a: "gob", b: "ban", locked: true }] }).forces;
    expect(orig).toEqual(frozen);
    const { forces, changes } = applyHostilityEdit(locked, { locks: [{ a: "ban", b: "gob", locked: false }] });
    expect(forces).toEqual(base());
    expect(changes).toEqual([{ kind: "lock", a: "ban", b: "gob", locked: false }]);
  });
  it("repeating the current state is a no-op with no change record", () => {
    const locked = lockGB().forces;
    expect(applyHostilityEdit(locked, { locks: [{ a: "gob", b: "ban", locked: true }] }).changes).toEqual([]);
    expect(applyHostilityEdit(base(), { locks: [{ a: "gob", b: "ban", locked: false }] }).changes).toEqual([]);
  });
  it("refuses to lock a pair that is hostile", () => {
    const t = base(); t.gob.hostileTo = ["ban"]; t.ban.hostileTo = ["gob"];
    const { forces, changes } = applyHostilityEdit(t, { locks: [{ a: "gob", b: "ban", locked: true }] });
    expect(changes).toEqual([{ kind: "lockRefused", a: "gob", b: "ban" }]);
    expect(forces.gob).not.toHaveProperty("peaceWith");
  });
  it("one edit setting hostile:false and locked:true applies both", () => {
    const t = base(); t.gob.hostileTo = ["ban"]; t.ban.hostileTo = ["gob"];
    const { forces, changes } = applyHostilityEdit(t, {
      pairs: [{ a: "gob", b: "ban", hostile: false }],
      locks: [{ a: "gob", b: "ban", locked: true }],
    });
    expect(forces.gob.peaceWith).toEqual(["ban"]);
    expect(forces.gob.hostileTo).toEqual([]);
    expect(changes.map((c) => c.kind)).toEqual(["pair", "lock"]);
  });
  it("hostile:true on a locked pair is refused with peaceLocked", () => {
    const locked = lockGB().forces;
    const { forces, changes } = applyHostilityEdit(locked, { pairs: [{ a: "gob", b: "ban", hostile: true }] });
    expect(forces).toEqual(locked);
    expect(changes).toEqual([{ kind: "peaceLocked", a: "gob", b: "ban" }]);
  });
  it("unlock plus hostile:true for the same pair applies both", () => {
    const locked = lockGB().forces;
    const { forces, changes } = applyHostilityEdit(locked, {
      pairs: [{ a: "gob", b: "ban", hostile: true }],
      locks: [{ a: "gob", b: "ban", locked: false }],
    });
    expect(forces.gob.hostileTo).toEqual(["ban"]);
    expect(forces.gob).not.toHaveProperty("peaceWith");
    expect(changes.map((c) => c.kind)).toEqual(["lock", "pair"]);
  });
  it("refuses to lock a pair with an all or allied force", () => {
    expect(applyHostilityEdit(base(), { locks: [{ a: "gob", b: "undead", locked: true }] }).changes)
      .toEqual([{ kind: "lockRefused", a: "gob", b: "undead" }]);
    const t = base(); t.ban.allied = true;
    const r = applyHostilityEdit(t, { locks: [{ a: "gob", b: "ban", locked: true }] });
    expect(r.changes).toEqual([{ kind: "lockRefused", a: "gob", b: "ban" }]);
    expect(r.forces.gob).not.toHaveProperty("peaceWith");
  });
  it("a mode switched to all in the same edit refuses the lock; stored lock survives and re-activates", () => {
    const r = applyHostilityEdit(base(), { modes: { gob: "all" }, locks: [{ a: "gob", b: "ban", locked: true }] });
    expect(r.changes.map((c) => c.kind)).toEqual(["mode", "lockRefused"]);
    const locked = lockGB().forces;
    const inert = applyHostilityEdit(locked, { modes: { gob: "all" } }).forces;
    expect(inert.gob.peaceWith).toEqual(["ban"]);
    const back = applyHostilityEdit(inert, { modes: { gob: "players" } }).forces;
    expect(isPeaceLocked(back, "gob", "ban")).toBe(true);
  });
  it("drops stale, self, party and duplicate ids from peaceWith on any edit", () => {
    const t = base();
    t.gob.peaceWith = ["ban", "ban", "ghost", "gob", "party"];
    t.ban.peaceWith = ["gob"];
    const { forces } = applyHostilityEdit(t, { modes: { orc: "all" } });
    expect(forces.gob.peaceWith).toEqual(["ban"]);
    const t2 = base(); t2.gob.peaceWith = ["ghost"];
    expect(applyHostilityEdit(t2, { modes: { orc: "all" } }).forces.gob).not.toHaveProperty("peaceWith");
  });
  it("ignores lock edits naming party, unknown ids, self or non-boolean", () => {
    const r = applyHostilityEdit(base(), { locks: [
      { a: "gob", b: "party", locked: true }, { a: "gob", b: "ghost", locked: true },
      { a: "gob", b: "gob", locked: true }, { a: "gob", b: "ban", locked: "yes" },
    ] });
    expect(r.changes).toEqual([]);
    expect(r.forces).toEqual(base());
  });
  it("describeHostilityChanges renders lock, unlock and refusals", () => {
    const n = (id) => ({ g: "Goblins", b: "Bandits", o: "Orcs" })[id] ?? id;
    expect(describeHostilityChanges([
      { kind: "lock", a: "g", b: "b", locked: true },
      { kind: "lock", a: "g", b: "o", locked: false },
      { kind: "lockRefused", a: "b", b: "o" },
      { kind: "peaceLocked", a: "g", b: "b" },
    ], n)).toBe("Goblins-Bandits peace locked; Goblins-Orcs peace unlocked; skipped (locked): Bandits-Orcs, Goblins-Bandits");
    expect(describeHostilityChanges([{ kind: "lock", a: "g", b: "b", locked: true }], n, { peaceLocked: "LOCK" }))
      .toBe("Goblins-Bandits LOCK");
  });
});
