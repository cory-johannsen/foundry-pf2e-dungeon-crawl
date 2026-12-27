// #2088: Foundry resolves `Compendium.<pack>.Item.<id>` by document _id only, so
// a name-style uuid ("...Item.Effect: Blood Soak") makes fromUuid return null and
// the ability that needs it is silently dropped. Every compendium uuid shipped in
// data/*.json must therefore be an id, and (when the pf2e data checkout is
// present) that id must exist in the pack.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import path from "node:path";
import { CONDITION_IDS } from "../scripts/condition-uuid.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { LINKED_EFFECT_UUID_RE } from "../scripts/npc-prose-table.mjs";
import { OFF_GUARD_UUID, OFF_GUARD_UUID_BY_ID, isOffGuardUuid, isUnsafeChoiceEffect } from "../scripts/feat-effect-choices.mjs";

const DATA_DIR = new URL("../data/", import.meta.url).pathname;
const PREFIX = "Compendium.pf2e.";
// uuid pack id -> folder under packs/pf2e in the pf2e data checkout
const PACK_FOLDER = { conditionitems: "conditions", "spells-srd": "spells" };

function* strings(v) {
  if (typeof v === "string") yield v;
  else if (Array.isArray(v)) for (const x of v) yield* strings(x);
  else if (v && typeof v === "object") for (const x of Object.values(v)) yield* strings(x);
}

/** whole-string uuids (not @UUID[...] links embedded in prose) */
function dataUuids() {
  const out = [];
  for (const f of readdirSync(DATA_DIR).filter((n) => n.endsWith(".json"))) {
    const json = JSON.parse(readFileSync(path.join(DATA_DIR, f), "utf8"));
    for (const s of strings(json)) if (s.startsWith(PREFIX)) out.push({ file: f, uuid: s });
  }
  return out;
}

const UUID_RE = /^Compendium\.pf2e\.([a-z0-9-]+)\.Item\.([A-Za-z0-9]{16})$/;
const all = dataUuids();

describe("data compendium uuids are id-based (#2088)", () => {
  it("finds the shipped uuids", () => expect(all.length).toBeGreaterThan(50));

  it("no data uuid ends in a name instead of a 16-char document id", () => {
    const bad = all.filter((u) => !UUID_RE.test(u.uuid)).map((u) => `${u.file}: ${u.uuid}`);
    expect(bad).toEqual([]);
  });

  it("the reviewed-table validator rejects a name-style linked-effect uuid and accepts the id form", () => {
    expect(LINKED_EFFECT_UUID_RE.test("Compendium.pf2e.bestiary-effects.Item.Effect: Blood Soak")).toBe(false);
    expect(LINKED_EFFECT_UUID_RE.test("Compendium.pf2e.bestiary-effects.Item.wPIGBcpCqCWgrCiq")).toBe(true);
  });
});

const check = checkPf2eDataDir();
describe.skipIf(check.missing)("data compendium uuids exist in the pf2e pack (#2088)", () => {
  it("every id is the _id of a document in its pack", () => {
    if (!check.ok) throw new Error(check.reason); // wrong version fails, absent checkout skips (#1909)
    const idsByPack = new Map();
    const idsOf = (pack) => {
      if (idsByPack.has(pack)) return idsByPack.get(pack);
      const root = path.join(check.packsDir, PACK_FOLDER[pack] ?? pack);
      const ids = new Set();
      const walk = (d) => {
        for (const n of readdirSync(d)) {
          const p = path.join(d, n);
          if (statSync(p).isDirectory()) walk(p);
          else if (n.endsWith(".json")) {
            try { ids.add(JSON.parse(readFileSync(p, "utf8"))._id); } catch { /* not a document */ }
          }
        }
      };
      if (existsSync(root)) walk(root);
      idsByPack.set(pack, ids);
      return ids;
    };
    const missing = [];
    for (const { file, uuid } of all) {
      const m = UUID_RE.exec(uuid);
      if (m && !idsOf(m[1]).has(m[2])) missing.push(`${file}: ${uuid}`);
    }
    expect(missing).toEqual([]);
  });
});

describe("Off-Guard GrantItem uuid accepts both forms (#2088)", () => {
  it("the name form and the document-id form are both allowed, anything else is unsafe", () => {
    const rules = (uuid) => [{ key: "GrantItem", uuid }];
    const dur = { unit: "rounds", value: 1 };
    expect(isUnsafeChoiceEffect(rules(OFF_GUARD_UUID), dur)).toBe(false);
    expect(isUnsafeChoiceEffect(rules(OFF_GUARD_UUID_BY_ID), dur)).toBe(false);
    expect(isOffGuardUuid("Compendium.pf2e.conditionitems.Item.kWc1fhmv9LBiTuei")).toBe(false);
    expect(isUnsafeChoiceEffect(rules("Compendium.pf2e.conditionitems.Item.kWc1fhmv9LBiTuei"), dur)).toBe(true);
  });
  it("the id form is the real Off-Guard condition _id", () => expect(CONDITION_IDS["off-guard"]).toBe(OFF_GUARD_UUID_BY_ID.split(".").pop()));
});

describe.skipIf(check.missing)("code-side uuid constants (#2088)", () => {
  it("OFF_GUARD_UUID is compared with pf2e's raw GrantItem rule uuid, not resolved", () => {
    if (!check.ok) throw new Error(check.reason);
    const raw = readFileSync(path.join(check.packsDir, "feat-effects/effect-come-and-get-me.json"), "utf8");
    const grants = JSON.parse(raw).system.rules.filter((r) => r.key === "GrantItem").map((r) => r.uuid);
    expect(grants).toContain(OFF_GUARD_UUID);
  });
});

// #2268: the two code-built call sites and the hardcoded constant are ids too (the data scan above cannot see `scripts/`).
describe.skipIf(check.missing)("code-built spell uuids are ids that exist in the pack (#2268)", () => {
  it("INITIATIVE_SPELL_UUIDS and parseSpellEffectEntry's id output name real spells-srd documents", async () => {
    if (!check.ok) throw new Error(check.reason);
    const { INITIATIVE_SPELL_UUIDS } = await import("../scripts/npc-initiative-spells.mjs");
    const { parseSpellEffectEntry } = await import("../scripts/npc-random-table.mjs");
    const { buildSpellUuidMap, resetSpellUuidMap } = await import("../scripts/spell-uuid.mjs");
    const ids = new Set();
    const walk = (d) => {
      for (const n of readdirSync(d)) {
        const p = path.join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (n.endsWith(".json")) { try { const j = JSON.parse(readFileSync(p, "utf8")); if (j._id && j.name) ids.add(`${j._id}|${j.name}`); } catch { /* not a document */ } }
      }
    };
    walk(path.join(check.packsDir, "spells"));
    const rows = [...ids].map((s) => ({ _id: s.split("|")[0], name: s.split("|").slice(1).join("|") }));
    const bad = [];
    for (const uuid of Object.values(INITIATIVE_SPELL_UUIDS)) if (!UUID_RE.test(uuid) || !rows.some((r) => uuid.endsWith(`.${r._id}`))) bad.push(uuid);
    buildSpellUuidMap(rows);
    try {
      const out = parseSpellEffectEntry("<li>takes the effects of the @UUID[Compendium.pf2e.spells-srd.Item.Charm]{Charm} spell</li>");
      if (!UUID_RE.test(out.spellUuid) || !rows.some((r) => out.spellUuid.endsWith(`.${r._id}`))) bad.push(out.spellUuid);
    } finally {
      resetSpellUuidMap();
    }
    expect(bad).toEqual([]);
  });
});
