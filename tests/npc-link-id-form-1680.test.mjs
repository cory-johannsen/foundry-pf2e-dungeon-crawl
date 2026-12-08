// #1680: pf2e 8.7.2 ships id-form compendium links with labels
// (`Item.<16-char id>]{Label}`); parsers that read a name out of the link, or
// match reviewed text that holds a raw link, must read the label instead.
// Fixtures are real 8.7.2 compendium items.
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { parseSummonAbility } from "../scripts/npc-summon-parse.mjs";
import { parseStrikePlusAbility } from "../scripts/npc-strike-shapes.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";

const live = JSON.parse(readFileSync(new URL("./fixtures/npc-link-id-form-8-7-2.json", import.meta.url), "utf8"));

describe("id-form links in other description parsers (#1680)", () => {
  it("Phantom Mount: the Marvelous Mount link is recognized by its label", () => {
    expect(parseSummonAbility(live.phantomMount)).toMatchObject({ shape: "derivedMount", params: { spellSlug: "marvelous-mount" } });
  });

  it("Phantom Mount: a link labelled as another spell is still refused", () => {
    const item = JSON.parse(JSON.stringify(live.phantomMount));
    item.system.description.value = item.system.description.value.replace("{Marvelous Mount}", "{Phantom Steed}");
    expect(parseSummonAbility(item)).toBeNull();
  });

  it("Mangling Rend: the linked bestiary effect keeps its real name, not its id", () => {
    expect(parseStrikePlusAbility(live.manglingRend)).toMatchObject({
      shape: "bundleWithBothHitRider",
      params: { effectName: "Effect: Mangling Rend" },
    });
  });

  it("Curse of Darkness: the reviewed override still matches the label-rendered text", () => {
    expect(parseSaveAbility(live.curseOfDarkness)).toMatchObject({ save: "fortitude", dc: 32, mode: "auto" });
  });
});
