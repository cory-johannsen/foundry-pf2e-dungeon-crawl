import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { classifyReactionItem } from "../scripts/npc-reaction-triggers.mjs";
import { reactionItemsFor, parseCrumbleDepthFeet } from "../scripts/npc-reactions.mjs";

// #961 coverage audit (#935's ratchet pattern). The fixture holds the REAL
// description text of every NPC reaction item (pf2e 8.5.0 bestiaries + Monster
// Core) whose Trigger the grammar recognizes, with the classification the
// parser produced when it was generated. Regenerate it (after confirming a
// change is an improvement) by re-running the parser over the pf2e packs.
const audit = JSON.parse(readFileSync(new URL("./fixtures/npc-other-reaction-audit.json", import.meta.url), "utf8"));

/** Floor for the number of offered (executable) reaction items; may only go up. */
const MIN_OFFERED = 65; // #1893: +6 (Savage x5 creatures, Tear Flesh)

function classify(row) {
  const item = { id: "x", name: row.reaction, type: "action", system: { actionType: { value: "reaction" }, description: { value: row.html } } };
  const c = classifyReactionItem(item);
  return { trigger: c.trigger?.kind ?? null, effect: c.effect?.shape ?? null, offered: c.executable };
}

describe("#961 coverage audit over real reaction text", () => {
  it("every golden row still parses to the recorded trigger, effect and offered flag", () => {
    for (const row of audit.rows) {
      expect(classify(row), `${row.creature}: ${row.reaction}`).toEqual({
        trigger: row.trigger,
        effect: row.effect,
        offered: row.offered,
      });
    }
  });

  it("the recorded counts are consistent with the rows", () => {
    expect(audit.rows.length).toBe(audit.counts.withParsedTrigger);
    expect(audit.rows.filter((r) => r.offered).length).toBe(audit.counts.offered);
    const byTrigger = {};
    for (const r of audit.rows) byTrigger[r.trigger] = (byTrigger[r.trigger] ?? 0) + 1;
    expect(byTrigger).toEqual(audit.counts.byTrigger);
  });

  it("offered coverage never drops (monotonic ratchet)", () => {
    expect(audit.counts.offered).toBeGreaterThanOrEqual(MIN_OFFERED);
    expect(audit.rows.filter((r) => r.offered).length).toBeGreaterThanOrEqual(MIN_OFFERED);
  });

  it("only wired triggers with an executable shape are ever offered", () => {
    for (const r of audit.rows.filter((x) => x.offered)) {
      expect(["allyAttacked", "attackedInReach", "actionInReach", "reactorGrabs", "reactorHit", "reactorDamaged", "proximityApproach", "proximityEndTurn", "proximityStartTurn", "escapeCritFail"]).toContain(r.trigger);
      expect(["counterStrike", "saveCondition", "saveDamage", "saveEffectWithDamage", "useAbility"]).toContain(r.effect);
    }
  });
});

// #1888: Trip Up (Gimmerling, Werendegar) is offered; the two Ankle Trap hazard items that share its name are not.
describe("#1888 Trip Up over real 8.7.2 text", () => {
  const tripUps = JSON.parse(readFileSync(new URL("./fixtures/trip-up-items.json", import.meta.url), "utf8")).filter((r) => r.name === "Trip Up");
  it("both audit rows are offered as saveEffectWithDamage on attackedInReach", () => {
    const rows = audit.rows.filter((r) => r.reaction === "Trip Up");
    expect(rows.map((r) => r.creature).sort()).toEqual(["Gimmerling", "Werendegar"]);
    for (const r of rows) expect({ trigger: r.trigger, effect: r.effect, offered: r.offered }, r.creature).toEqual({ trigger: "attackedInReach", effect: "saveEffectWithDamage", offered: true });
  });
  it("the pack items classify as offered for the two creatures and not for either Ankle Trap", () => {
    const offered = Object.fromEntries(
      tripUps.map((r) => [r.creature, classifyReactionItem({ id: "x", name: r.name, type: "action", system: r.system }).executable]),
    );
    expect(offered).toEqual({ Gimmerling: true, Werendegar: true, "Ankle Trap (1-2)": false, "Ankle Trap (3-4)": false });
  });
  it("the audit rows' html is the pack items' html (the hash pin matches the recorded text)", () => {
    for (const row of audit.rows.filter((r) => r.reaction === "Trip Up")) {
      const item = tripUps.find((t) => t.creature === row.creature);
      expect(row.html, row.creature).toBe(item.system.description.value);
    }
  });
});

// #1422: the registry-driven ability-invoking/moving reactions (Slink, Crumble,
// Overwhelming Light). They are NOT derived counter-Strikes, so the derived
// audit above never counts them as `offered` (its rows keep effect null / not
// offered, and no derived count changes); this block pins their real text and
// that the registry recognizes each as the wired kind.
describe("#1422 registry-wired invoking reactions over real text", () => {
  const rows = audit.registryInvoking?.rows ?? [];
  const actorFor = (row) => ({
    type: "npc",
    items: [{ id: "x", name: row.reaction, type: "action", system: { actionType: { value: "reaction" }, description: { value: row.html } } }],
  });

  it("the fixture holds the three real items", () => {
    expect(rows.map((r) => r.reaction).sort()).toEqual(["Crumble", "Overwhelming Light", "Slink"]);
    expect(audit.registryInvoking?.offered).toBe(3);
  });

  it("each is recognized by the registry as its wired kind and trigger", () => {
    for (const row of rows) {
      const found = reactionItemsFor(actorFor(row));
      expect(found, row.reaction).toHaveLength(1);
      expect({ id: found[0].def.id, kind: found[0].def.kind, trigger: found[0].def.triggers[0] }, row.reaction).toEqual({
        id: row.defId,
        kind: row.kind,
        trigger: row.trigger,
      });
    }
  });

  it("Crumble's depth parses from the real text, and the derived grammar never double-offers any of them", () => {
    const crumble = rows.find((r) => r.reaction === "Crumble");
    expect(parseCrumbleDepthFeet(actorFor(crumble).items[0])).toBe(10);
    for (const row of rows) expect(classify(row).offered, row.reaction).toBe(false);
  });
});

// #1402: the seven after-the-event reactions (Retaliating Strike, Vengeful Throw,
// Wrappings Lash, Tail Lash, Quill Thrust, Boiling Blood, Hell's Sting) over the
// REAL pf2e 8.7.2 text of every creature that carries one, across all bestiary
// packs (the main rows above are the core bestiaries only).
describe("#1402 after-the-event reactions over real 8.7.2 text", () => {
  const rows = audit.afterEventReactions?.rows ?? [];

  it("the fixture holds all 43 real items of the seven abilities", () => {
    expect(rows).toHaveLength(43);
    expect([...new Set(rows.map((r) => r.reaction))].sort()).toEqual(
      ["Boiling Blood", "Hell's Sting", "Quill Thrust", "Retaliating Strike", "Tail Lash", "Vengeful Throw", "Wrappings Lash"],
    );
  });

  it("every row classifies to its recorded trigger, effect and is offered", () => {
    for (const row of rows) {
      expect(classify(row), `${row.creature}: ${row.reaction}`).toEqual({ trigger: row.trigger, effect: row.effect, offered: true });
    }
  });

  it("every main row of the seven abilities is offered", () => {
    const names = new Set(rows.map((r) => r.reaction));
    const main = audit.rows.filter((r) => names.has(r.reaction));
    expect(main).toHaveLength(25);
    for (const r of main) expect(r.offered, `${r.creature}: ${r.reaction}`).toBe(true);
  });

  it("#1403: every Tail Lash and Wrappings Lash row, core and 8.7.2, is the actionInReach trigger", () => {
    const isLash = (r) => r.reaction === "Tail Lash" || r.reaction === "Wrappings Lash";
    const core = audit.rows.filter(isLash);
    const all = rows.filter(isLash);
    expect(core).toHaveLength(10);
    expect(all).toHaveLength(24);
    for (const r of [...core, ...all]) {
      expect(r.trigger, `${r.creature}: ${r.reaction}`).toBe("actionInReach");
      expect(r.offered).toBe(true);
    }
    expect(audit.counts.byTrigger.actionInReach).toBe(10);
    expect(audit.counts.byTrigger.attackedInReach).toBe(6);
  });

  it("the save-damage items carry their DC and dice inline (it varies per creature, so it is read at run time)", () => {
    for (const row of rows.filter((r) => r.effect === "saveDamage")) {
      expect(row.html, row.creature).toMatch(/@Check\[(reflex|will)\|dc:\d+\|basic\]/);
      expect(row.html, row.creature).toMatch(/@Damage\[\d+d6\[(fire|mental)\]\]/);
    }
    const dcs = new Set(rows.filter((r) => r.reaction === "Boiling Blood").map((r) => /dc:(\d+)/.exec(r.html)[1]));
    expect(dcs.size).toBeGreaterThan(1);
  });
});

// #1421: Fast Swallow ("<self> Grabs a creature" -> "<self> uses Swallow Whole"), the useAbility shape,
// over the real pf2e 8.7.2 text of all 23 items. The core rows above hold ten of them (all offered).
describe("#1421 Fast Swallow over real 8.7.2 text", () => {
  const rows = audit.fastSwallowReactions?.rows ?? [];

  it("the fixture holds all 23 real items; the ten core Fast Swallow rows are all offered as useAbility", () => {
    expect(rows).toHaveLength(23);
    const core = audit.rows.filter((r) => r.reaction === "Fast Swallow");
    expect(core).toHaveLength(10);
    for (const r of core) expect({ trigger: r.trigger, effect: r.effect, offered: r.offered }, r.creature).toEqual({ trigger: "reactorGrabs", effect: "useAbility", offered: true });
  });

  it("every row classifies to its recorded trigger, effect and offered flag", () => {
    for (const row of rows) {
      expect(classify(row), `${row.creature}: ${row.reaction}`).toEqual({ trigger: row.trigger, effect: row.effect, offered: row.offered });
    }
  });

  it("22 are offered; only the Gluttonworm (an extra Gulping Charge trigger) is not", () => {
    expect(rows.filter((r) => r.offered)).toHaveLength(22);
    expect(rows.filter((r) => !r.offered).map((r) => r.creature)).toEqual(["Gluttonworm"]);
  });
});

// #1893: the escapeCritFail audit rows (Savage, Tear Flesh) and the luck-reaction table's per-row verdicts. The table is
// the record of what is on and what is off and why; this block pins that every row is accounted for, every off row says
// why, and the audit and the table agree on the real items.
describe("#1893 skill-check reactions in the audit", () => {
  const escapeRows = audit.rows.filter((r) => r.trigger === "escapeCritFail");
  it("Savage on five creatures and Tear Flesh are all offered as a counter-Strike", () => {
    expect(escapeRows.map((r) => `${r.creature}: ${r.reaction}`).sort()).toEqual([
      "Barbtongued Wyvern: Savage",
      "Barnacle Ghoul: Tear Flesh",
      "Bloodwing: Savage",
      "Bloom Wyvern: Savage",
      "Minognos-Ushad: Savage",
      "Wyvern: Savage",
    ]);
    for (const r of escapeRows) expect({ effect: r.effect, offered: r.offered }, r.creature).toEqual({ effect: "counterStrike", offered: true });
  });

  const table = JSON.parse(readFileSync(new URL("../data/npc-skill-reactions.json", import.meta.url), "utf8"));
  const rows = table.entries ?? table.rows ?? table;
  it("every luck-table row is on or off, and every off row states its reason", () => {
    expect(rows.length).toBeGreaterThanOrEqual(8);
    for (const row of rows) {
      expect(["on", "off"], row.key).toContain(row.status);
      if (row.status === "off") expect(typeof row.reason === "string" && row.reason.trim().length > 20, `${row.key} reason`).toBe(true);
    }
    expect(rows.filter((r) => r.status === "off").map((r) => r.key).sort()).toEqual([
      "skill-reaction|guidance-through-tales",
      "skill-reaction|indispensable-savvy",
      "skill-reaction|rewind-fate",
    ]);
    expect(rows.filter((r) => r.status === "on")).toHaveLength(5);
  });
});

// #1887: the reactions that act before the hit or damage lands. The derived rows above never claimed them (the parser has
// no pre-resolution point); this section records, per real pf2e 8.7.2 item, which registry row handles it by description
// hash, and why every other same-named item stays off. tools/audit-before-hit-reactions.mjs regenerates it from the packs.
describe("#1887 before-the-hit reactions over real 8.7.2 text", () => {
  const section = audit.beforeHitReactions;
  const items = JSON.parse(readFileSync(new URL("./fixtures/npc-before-hit-items.json", import.meta.url), "utf8"));
  const verdicts = (name) => Object.fromEntries(Object.entries(section.rows.filter((r) => r.reaction === name).reduce((acc, r) => ({ ...acc, [r.defId ?? "off"]: (acc[r.defId ?? "off"] ?? 0) + 1 }), {})));

  it("one row per real item, each row's verdict is what the real registry answers for that item", () => {
    expect(section.rows).toHaveLength(items.length);
    expect(section.offered).toBe(section.rows.filter((r) => r.offered).length);
    items.forEach((item, i) => {
      const row = section.rows[i];
      expect([row.creature, row.reaction, row.pack]).toEqual([item.creature, item.name, item.pack]);
      const actor = { type: "npc", items: [{ id: "x", name: item.name, type: "action", system: item.system }] };
      const ids = reactionItemsFor(actor).map((f) => f.def.id);
      if (row.defId) expect(ids, `${row.creature}: ${row.reaction}`).toContain(row.defId);
      else expect(typeof row.reason === "string" && row.reason.length > 20, `${row.creature}: ${row.reaction} reason`).toBe(true);
    });
  });

  it("Retract Body (all 9 creatures), the Dragon Turtle's Shell Block (3) and every Nimble Dodge are handled; the other Shell Blocks are off with a reason", () => {
    expect(verdicts("Retract Body")).toEqual({ "retract-body": 9 });
    expect(verdicts("Shell Block")).toEqual({ "shell-block": 3, off: 2 });
    expect(verdicts("Nimble Dodge")).toEqual({ "nimble-dodge": 61 });
    expect(section.rows.filter((r) => r.reaction === "Shell Block" && !r.defId).map((r) => r.creature).sort()).toEqual(["Graveshell", "Ledalusca"]);
  });

  it("Archon's Protection: all nine creatures are handled by archons-protection", () => {
    expect(verdicts("Archon's Protection")).toEqual({ "archons-protection": 9 });
  });

  it("the seam record names every attacker kind an NPC protector is off for, with a reason, on each ally-protection row", () => {
    const off = section.seamLimits.filter((l) => !l.protected);
    expect(off.map((l) => l.attackerKind.split(" (")[0])).toEqual([
      "an NPC reaction's save damage",
      "Archon's Aegis's own damage to the enemy",
      "persistent damage ticks",
      "trap and hazard damage",
      "HP-bar edits, the module's own applyDamage calls and cards with no origin item",
    ]);
    for (const l of section.seamLimits) expect(l.reason.length, l.attackerKind).toBeGreaterThan(20);
    const protectors = section.rows.filter((r) => ["archons-protection", "archons-aegis", "glimpse-of-redemption-npc"].includes(r.defId));
    expect(protectors).toHaveLength(11);
    for (const r of protectors) expect(r.unsupportedAttackerKinds, `${r.creature}: ${r.reaction}`).toEqual(off.map((l) => l.attackerKind));
    for (const r of section.rows.filter((x) => !protectors.includes(x))) expect(r.unsupportedAttackerKinds, r.creature).toBeUndefined();
  });

  it("Archon's Aegis and the Shabti's Glimpse of Redemption are handled; the Aasimar Redeemer's and Jahsi's stay off with a reason", () => {
    expect(verdicts("Archon's Aegis")).toEqual({ "archons-aegis": 1 });
    expect(verdicts("Glimpse of Redemption")).toEqual({ "glimpse-of-redemption-npc": 1, off: 2 });
    expect(section.rows.filter((r) => r.reaction === "Glimpse of Redemption" && !r.defId).map((r) => r.creature).sort()).toEqual(["Aasimar Redeemer", "Jahsi"]);
    expect(section.rows.find((r) => r.creature === "Shabti Redeemer").defId).toBe("glimpse-of-redemption-npc");
  });
});
