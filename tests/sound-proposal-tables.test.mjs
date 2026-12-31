import { describe, it, expect } from "vitest";
import { PACK_TABLES } from "../tools/lib/sound-proposal-tables.mjs";
import { SLOT_DEFAULTS, SHORTLIST } from "../scripts/sound-slots.mjs";
import { proposeFile } from "../tools/lib/sound-proposals.mjs";

// #4404 Step 1: every PACK_TABLES entry (any pack) names real slot keys and non-empty keywords; the gAudioBundle-1 table stays on folders the shortlist already offers.
const slotKeys = Object.keys(SLOT_DEFAULTS);

describe("PACK_TABLES (every pack)", () => {
  it("each table is a non-empty object of real slot keys with non-empty keyword arrays", () => {
    expect(Object.keys(PACK_TABLES).length).toBeGreaterThan(0);
    for (const [id, table] of Object.entries(PACK_TABLES)) {
      expect(Object.keys(table).length, id).toBeGreaterThan(0);
      for (const [slot, words] of Object.entries(table)) {
        expect(slotKeys, `${id}: ${slot}`).toContain(slot);
        expect(Array.isArray(words) && words.length > 0, `${id}: ${slot}`).toBe(true);
        for (const w of words) expect(typeof w === "string" && w.trim().length > 0, `${id}: ${slot}: ${w}`).toBe(true);
      }
    }
  });
});

describe("PACK_TABLES['gAudioBundle-1'] (#4404)", () => {
  const table = PACK_TABLES["gAudioBundle-1"];
  it("exists, and every keyword is a folder SHORTLIST already offers for that slot", () => {
    expect(table).toBeDefined();
    for (const [slot, words] of Object.entries(table)) for (const w of words) expect(SHORTLIST[slot] ?? [], `${slot}: ${w}`).toContain(`modules/gAudioBundle-1/${w}`);
  });
  it("maps every gAudioBundle-1 folder the shortlist offers (none dropped, none stretched beyond it)", () => {
    const offered = {};
    for (const [slot, folders] of Object.entries(SHORTLIST)) for (const f of folders) if (f.startsWith("modules/gAudioBundle-1/")) (offered[slot] ??= []).push(f.slice("modules/gAudioBundle-1/".length));
    expect(table).toEqual(offered);
  });
  it("a file outside every table folder is proposed for nothing (names only)", () => {
    expect(proposeFile("gAudioBundle-1", "src/Made Up Elsewhere/example.ogg", table, slotKeys)).toEqual([]);
  });
  it("a file in a table folder is proposed only for slots of that folder", () => {
    for (const words of Object.values(table)) for (const w of words) {
      const got = proposeFile("gAudioBundle-1", `${w}/example.ogg`, table, slotKeys);
      for (const g of got) expect(table[g], `${w} -> ${g}`).toContain(w);
    }
  });
});

describe("PACK_TABLES['gAudioBundle-2'] (#4405)", () => {
  const table = PACK_TABLES["gAudioBundle-2"];
  const offered = (slot) => SHORTLIST[slot] ?? [];
  it("exists, and every keyword is a folder SHORTLIST already offers for that slot (nothing stretched beyond it)", () => {
    expect(table).toBeDefined();
    for (const [slot, words] of Object.entries(table)) for (const w of words) expect(offered(slot), `${slot}: ${w}`).toContain(`modules/gAudioBundle-2/${w}`);
  });
  it("leaves out the generic libraries on purpose", () => {
    const all = Object.values(table).flat();
    for (const generic of ["src/Impacts", "src/Elemental", "src/Energy", "src/Ethereal Breaths"]) expect(all, generic).not.toContain(generic);
    expect(table.strikeHitPiercing).toBeUndefined();
    expect(table.spellHitMental).toBeUndefined();
    expect(table.spellHit).toBeUndefined();
  });
  it("maps a slot's hit and miss variants together for the elements it names", () => {
    for (const el of ["Fire", "Cold", "Electricity", "Acid", "Void"]) expect(table[`spellMiss${el}`]).toEqual(table[`spellHit${el}`]);
  });
});

describe("PACK_TABLES['gAudioBundle-3'] (#4406)", () => {
  const table = PACK_TABLES["gAudioBundle-3"];
  const offered = (slot) => SHORTLIST[slot] ?? [];
  it("exists, and every keyword is a folder SHORTLIST already offers for that slot (nothing stretched beyond it)", () => {
    expect(table).toBeDefined();
    for (const [slot, words] of Object.entries(table)) for (const w of words) expect(offered(slot), `${slot}: ${w}`).toContain(`modules/gAudioBundle-3/${w}`);
  });
  it("leaves out the generic libraries on purpose", () => {
    const all = Object.values(table).flat();
    for (const generic of ["src/Magic Spells, Buffs And Attacks", "src/Power Accents", "src/Organic Lifeform Textures", "src/Melee", "src/Nocked"]) expect(all, generic).not.toContain(generic);
    expect(table.spellHitFire).toBeUndefined();
    expect(table.strikeHitCrossbow).toBeUndefined();
  });
  it("maps a slot's hit and miss variants together", () => {
    expect(table.spellMissMental).toEqual(table.spellHitMental);
    expect(table.doorUnlock).toEqual(table.doorLock);
  });
});

describe("PACK_TABLES['gAudioBundle-4'] (#4407)", () => {
  const table = PACK_TABLES["gAudioBundle-4"];
  const offered = (slot) => SHORTLIST[slot] ?? [];
  it("exists, and every keyword is a folder SHORTLIST already offers for that slot (nothing stretched beyond it)", () => {
    expect(table).toBeDefined();
    for (const [slot, words] of Object.entries(table)) for (const w of words) expect(offered(slot), `${slot}: ${w}`).toContain(`modules/gAudioBundle-4/${w}`);
  });
  it("maps the two folders whose name plainly fits the slot", () => {
    expect(table).toEqual({ creatureDeath: ["src/Scream"], strikeMiss: ["src/Whooshes"] });
  });
  it("leaves out the generic folders SHORTLIST offers for gAudioBundle-4 on purpose", () => {
    const all = Object.values(table).flat();
    for (const generic of ["src/Sorcery", "src/Trailer Hits And Impacts", "src/Ui Mechanical", "src/Squeaks And Creaks", "src/Tools And Wood"]) expect(all, generic).not.toContain(generic);
    expect(table.trapTrigger).toBeUndefined();
    expect(table.doorOpen).toBeUndefined();
    expect(table.doorLock).toBeUndefined();
    expect(table.strikeCriticalHit).toBeUndefined();
    expect(table.spellHitVoid).toBeUndefined();
  });
  it("a file in a mapped folder is proposed only for that folder's slots, one outside every folder for nothing", () => {
    expect(proposeFile("gAudioBundle-4", "src/Made Up Elsewhere/example.ogg", table, slotKeys)).toEqual([]);
    for (const words of Object.values(table)) for (const w of words) {
      for (const g of proposeFile("gAudioBundle-4", `${w}/example.ogg`, table, slotKeys)) expect(table[g], `${w} -> ${g}`).toContain(w);
    }
    expect(proposeFile("gAudioBundle-4", "src/Whooshes/Rope Swing Big.ogg", table, slotKeys)).toContain("strikeMiss");
    expect(proposeFile("gAudioBundle-4", "src/Scream/Troll Death 01.ogg", table, slotKeys)).toContain("creatureDeath");
  });
});
