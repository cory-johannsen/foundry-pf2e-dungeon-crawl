// #1890: Go Dark prose entries for Urkhas, the Gloaming Will-o'-Wisp, Sacuishu and the Dread Wisp.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { validateProseTable, matchProseEntry, descriptionHash } from "../scripts/npc-prose-table.mjs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const reveal = load("data/npc-go-dark-reveal.json").entries;
const slice = load("tests/fixtures/go-dark-reveal-slice.json").creatures;
const data = checkPf2eDataDir();

// entry key -> [reveal-table creature, slice actor holding the real item, pack file under packs/pf2e, revealing Strike]
const WISPS = {
  "go-dark|urkhas": ["Urkhas", "Urkhas (3-4)", "pfs-season-2-bestiary/2-23/urkhas-3-4.json", "shock"],
  "go-dark|gloaming-will-o-wisp": ["Gloaming Will-o'-Wisp", "Gloaming Will-o'-Wisp", "agents-of-edgewatch-bestiary/book-4-assault-on-hunting-lodge-seven/gloaming-will-o-wisp.json", "shock"],
  "go-dark|sacuishu": ["Sacuishu", "Sacuishu", "abomination-vaults-bestiary/book-2-hands-of-the-devil/sacuishu.json", "shock"],
  "go-dark|dread-wisp": ["Dread Wisp", "Dread Wisp", "abomination-vaults-bestiary/book-3-eyes-of-empty-death/dread-wisp.json", "draining-touch"],
  "go-dark|sicklight-wisp": ["Sicklight Wisp", "Sicklight Wisp", "vaultlines-bestiary/adventure-toolbox/sicklight-wisp.json", "touch"],
};
const byKey = (k) => table.find((e) => e.key === k);
const sliceItem = (actor) => slice.find((c) => c.actor === actor).goDark;

describe("Go Dark prose entries for four more wisps (#1890)", () => {
  it("the table validates and holds the five new entries beside the will-o'-wisp", () => {
    const { entries, problems } = validateProseTable(table);
    expect(problems).toEqual([]);
    expect(entries).toHaveLength(table.length);
    for (const key of ["go-dark|will-o-wisp", ...Object.keys(WISPS)]) expect(byKey(key), key).toBeTruthy();
    expect(table.filter((e) => e.name === "Go Dark")).toHaveLength(6);
  });

  for (const [key, [creature, actor, , strike]] of Object.entries(WISPS)) {
    describe(key, () => {
      const e = () => byKey(key);

      it("copies the will-o'-wisp shape: 1 action, not while Invisible, go-dark roll option, no steps", () => {
        expect(e()).toMatchObject({
          name: "Go Dark", cost: 1, requirements: ["notHasCondition:invisible"], steps: [],
          toggleVia: { kind: "rollOption", domain: "all", option: "go-dark" }, fixture: { name: "Go Dark", cost: 1 },
        });
      });

      it("its limitation names this creature's own revealing Strike and the #1394 reveal", () => {
        expect(e().limitations).toHaveLength(1);
        expect(e().limitations[0]).toContain(`${{ shock: "shock", "draining-touch": "draining touch", touch: "touch" }[strike]} `);
        expect(e().limitations[0]).toContain("#1394");
        expect(e().reviewer).toContain(".json");
      });

      it("its fixture hash equals the reveal table's goDarkHash for the creature", () => {
        const row = reveal.find((r) => r.creature === creature);
        expect(e().fixture.descriptionHash).toBe(row.goDarkHash);
        expect(row.attackSlug).toBe(strike);
        expect(descriptionHash(sliceItem(actor).system.description.value)).toBe(e().fixture.descriptionHash);
      });

      it("matches its own item text (compendium shape) and not a one-word-changed copy", () => {
        const real = sliceItem(actor);
        expect(matchProseEntry(table, real).entry?.key).toBe(key);
        const drifted = structuredClone(real);
        drifted.system.description.value = drifted.system.description.value.replace(/extinguishes|deactivates/, "snuffs");
        expect(drifted.system.description.value).not.toBe(real.system.description.value);
        const r = matchProseEntry(table, drifted);
        expect(r.entry).toBeNull();
        expect(r.stale?.name).toBe("Go Dark");
      });

      it.skipIf(data.missing)("its hash and cost match the real pf2e pack item", () => {
        requirePf2eDataDir();
        const rel = WISPS[key][2];
        const real = JSON.parse(readFileSync(`${data.packsDir}/${rel}`, "utf8")).items.find((i) => i.name === "Go Dark");
        expect(descriptionHash(real.system.description.value)).toBe(e().fixture.descriptionHash);
        expect(real.system.actions.value).toBe(e().fixture.cost);
        expect(rel.startsWith(`${e().source}/`)).toBe(true);
        expect(e().reviewer).toContain(rel.split("/").pop());
      });
    });
  }

  it("Urkhas (3-4) and (5-6) share the one entry; the Sicklight Wisp (#2310) matches its own, and Urkhas's text does not match it", () => {
    expect(matchProseEntry(table, sliceItem("Urkhas (5-6)")).entry?.key).toBe("go-dark|urkhas");
    expect(matchProseEntry(table, sliceItem("Sicklight Wisp")).entry?.key).toBe("go-dark|sicklight-wisp");
    const urkhasText = structuredClone(sliceItem("Urkhas (3-4)"));
    expect(matchProseEntry([byKey("go-dark|sicklight-wisp")], urkhasText).entry).toBeNull();
  });

  it("Sicklight Wisp (#2310): text pins (hash, id, 1 action) and a limitation naming the touch reveal", () => {
    const e = byKey("go-dark|sicklight-wisp");
    expect(e.fixture.descriptionHash).toBe("0a4ccdeaa5cc16");
    expect(e.source).toBe("vaultlines-bestiary");
    expect(e.reviewer).toContain("sicklight-wisp.json");
    expect(sliceItem("Sicklight Wisp")._id).toBe("OIB8c2iLciTwqWuV");
    expect(sliceItem("Sicklight Wisp").system.actions.value).toBe(1);
    expect(e.summary).toBe("Go Dark: deactivate its Sicklight Glow and become Invisible until it uses this action again");
    expect(e.offSummary).toBe("Go Dark: relight its Sicklight Glow, ending Invisible");
  });

  it("summaries use each creature's own wording", () => {
    expect(byKey("go-dark|urkhas").summary).toContain("its glow");
    expect(byKey("go-dark|gloaming-will-o-wisp").summary).toContain("hypnotic glow");
    expect(byKey("go-dark|sacuishu").summary).toContain("her glow");
    expect(byKey("go-dark|dread-wisp").summary).toBe("Go Dark: extinguish its Dread Flickering and become Invisible until it uses this action again");
    expect(byKey("go-dark|dread-wisp").offSummary).toBe("Go Dark: relight its Dread Flickering, ending Invisible");
    expect(byKey("go-dark|sacuishu").offSummary).toContain("her glow");
  });
});

// Live shape: pf2e's actor.itemTypes.action is an Array of items with `id` (not the pack's `_id`);
// actor.rollOptions is a plain object; actor.hasCondition(slug) reads the live conditions.
const liveItem = (actor) => {
  const src = structuredClone(sliceItem(actor));
  return { id: src._id, name: src.name, type: "action", system: { ...src.system, frequency: null } };
};
function setup(actor, { flags = {}, conditions = [], rollOptions = {} } = {}) {
  const wisp = { type: "npc", getFlag: (_ns, k) => flags[k], rollOptions, hasCondition: (s) => conditions.includes(s), itemTypes: { action: [liveItem(actor)] } };
  const deps = { table, actorActionItems: (a) => a.itemTypes.action, actionItemSlug: (i) => i.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), isAbilityRecharged: vi.fn(() => true) };
  return { combat: {}, combatant: { id: "cb1", actor: wisp }, deps };
}

describe("the vocabulary offers Go Dark for the four wisps (#1890)", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

  for (const [key, [, actor]] of Object.entries(WISPS)) {
    it(`${key}: on when visible, off once toggled, nothing when Invisible from elsewhere`, () => {
      const a = setup(actor);
      const out = buildNpcProseVocabulary(a.combat, a.combatant, 3, a.deps);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ family: "prose", entryKey: key, name: "Go Dark", cost: 1, mode: "on", slug: "go-dark:on", summary: byKey(key).summary });

      const flagged = setup(actor, { flags: { activeToggles: [{ stateKey: key, itemId: liveItem(actor).id, regionIds: [] }] }, conditions: ["invisible"] });
      const off = buildNpcProseVocabulary(flagged.combat, flagged.combatant, 3, flagged.deps);
      expect(off[0]).toMatchObject({ mode: "off", entryKey: key, summary: byKey(key).offSummary });

      const byRollOption = setup(actor, { rollOptions: { all: { "go-dark": true } }, conditions: ["invisible"] });
      expect(buildNpcProseVocabulary(byRollOption.combat, byRollOption.combatant, 3, byRollOption.deps)[0].mode).toBe("off");

      const elsewhere = setup(actor, { conditions: ["invisible"] });
      expect(buildNpcProseVocabulary(elsewhere.combat, elsewhere.combatant, 3, elsewhere.deps)).toEqual([]);
    });
  }
});
