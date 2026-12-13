// #2288: the three registry rows (Instant Return, Fake Out, Redirecting Shot), pinned to the real pf2e 8.7.2 pack text by name AND
// description hash (the existing `descriptionHashes` pin, #1887), and their new triggers.
import { readFileSync, existsSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { describe, it, expect } from "vitest";
import { REACTION_DEFS, REACTION_TRIGGERS, reactionItemsFor } from "../scripts/npc-reactions.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { FEATS, featItem } from "./helpers/ally-reactions-fixture.mjs";

const PLAN_HASH = { "instant-return": "07f81026831df9", "fake-out": "14c35391993573", "redirecting-shot": "0e976404dacbfc" };
const PACK = { "instant-return": "level-16/instant-return.json", "fake-out": "level-2/fake-out.json", "redirecting-shot": "level-10/redirecting-shot.json" };
const TRIGGER = { "instant-return": "targetedByAttackMiss", "fake-out": "allyAttackIncoming", "redirecting-shot": "allyMissedRanged" };
const KIND = { "instant-return": "instantReturn", "fake-out": "fakeOut", "redirecting-shot": "redirectingShot" };

const actorWith = (...items) => ({ type: "character", items, itemTypes: { feat: items } });
const rowFor = (actor, id) => reactionItemsFor(actor).find((f) => f.def.id === id);

describe("the Gunslinger ally-reaction rows (#2288)", () => {
  it.each(Object.keys(PLAN_HASH))("%s: a registry row pinned to the pack text hash, on its own new trigger", (id) => {
    const def = REACTION_DEFS.find((d) => d.id === id);
    expect(def).toBeTruthy();
    expect(def.descriptionHashes).toEqual([PLAN_HASH[id]]);
    expect(def.triggers).toEqual([TRIGGER[id]]);
    expect(def.kind).toBe(KIND[id]);
    expect(REACTION_TRIGGERS).toContain(TRIGGER[id]);
    expect(typeof def.policy).toBe("function");
  });

  it.each(Object.keys(PLAN_HASH))("%s: the real feat is a reaction item whose text hash equals the row's pin", (id) => {
    expect(FEATS[id].system.actionType.value).toBe("reaction");
    expect(descriptionHash(FEATS[id].system.description.value)).toBe(PLAN_HASH[id]);
    expect(rowFor(actorWith(featItem(id)), id)?.def.id).toBe(id);
  });

  it.each(Object.keys(PLAN_HASH))("%s: a drifted text disables the row, and so does a different name", (id) => {
    const drifted = featItem(id);
    drifted.system.description.value = drifted.system.description.value.replace(/<p>/, "<p>Changed. ");
    expect(rowFor(actorWith(drifted), id)).toBeUndefined();
    const renamed = featItem(id);
    renamed.name = "Something Else";
    expect(rowFor(actorWith(renamed), id)).toBeUndefined();
  });

  it("each real feat matches only its own row (no other row newly matches)", () => {
    for (const id of Object.keys(PLAN_HASH)) {
      const ids = reactionItemsFor(actorWith(featItem(id))).map((f) => f.def.id);
      expect(ids, id).toEqual([id]);
    }
  });

  it("the three rows are not gated on the owner-pinned misfire rule (no feat text applies a misfire)", () => {
    for (const id of Object.keys(PLAN_HASH)) expect(FEATS[id].system.description.value).not.toMatch(/misfire/i);
    for (const id of Object.keys(PLAN_HASH)) expect(JSON.stringify(REACTION_DEFS.find((d) => d.id === id))).not.toMatch(/misfire/i);
  });

  const data = checkPf2eDataDir();
  const packDir = data.ok ? `${data.packsDir}/feats/class/gunslinger/` : "";
  it.skipIf(!data.ok || !existsSync(packDir))("the fixture text is still the installed pack's text (hash equality with the version-checked pf2e data)", () => {
    for (const id of Object.keys(PLAN_HASH)) {
      const pack = JSON.parse(readFileSync(packDir + PACK[id], "utf8"));
      expect(descriptionHash(pack.system.description.value), id).toBe(PLAN_HASH[id]);
    }
  });
});
