import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { parseBreathWeaponEffect } from '../scripts/agent-candidates.mjs';
import { checkPf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';

// #2096: every real cone-breath action in the pf2e 8.7.2 packs, through the real parser. Skipped without ~/pf2e-data.
const data = checkPf2eDataDir();

// The parser as it was before #2096 (delete once this change has landed): save in `dc:N|basic` order only,
// first damage term only, recharge only with a space before `#`.
function legacyParse(html) {
  const damageMatch = /@Damage\[(\d+d\d+)\[(\w+)\]/.exec(html);
  const templateMatch = /@Template\[(\w+)\|distance:(\d+)\]/.exec(html);
  const checkMatch = /@Check\[(\w+)\|dc:(\d+)\|basic\b/.exec(html);
  if (!damageMatch || !templateMatch || !checkMatch) return null;
  const rechargeMatch = /\[\[\/gmr (\d+d\d+) #Recharge/.exec(html);
  return {
    damageFormula: damageMatch[1], damageType: damageMatch[2], areaType: templateMatch[1],
    distanceFeet: Number(templateMatch[2]), save: checkMatch[1], dc: Number(checkMatch[2]),
    rechargeFormula: rechargeMatch ? rechargeMatch[1] : null,
  };
}

function* jsonFiles(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) yield* jsonFiles(full);
    else if (name.endsWith('.json')) yield full;
  }
}

/** [{ actor, name, html }] for every action item whose text has a cone template and a damage enricher. */
function coneActions(packsDir) {
  const found = [];
  for (const file of jsonFiles(packsDir)) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes('Template[cone') || !text.includes('"type": "npc"')) continue;
    const actor = JSON.parse(text);
    if (actor.type !== 'npc') continue;
    for (const item of actor.items ?? []) {
      const html = item.system?.description?.value ?? '';
      if (item.type === 'action' && html.includes('@Template[cone') && html.includes('@Damage[')) found.push({ actor: actor.name, name: item.name, html });
    }
  }
  return found;
}

describe.skipIf(!data.ok)('breath weapon pack audit (#2096)', () => {
  const actions = data.ok ? coneActions(data.packsDir) : [];

  it('the four Magma Dragon Pyroclastic Breaths (every pack copy) now parse with fire and bludgeoning', () => {
    const magma = actions.filter((a) => a.name === 'Pyroclastic Breath' && /^Magma /.test(a.actor));
    expect(magma.length).toBeGreaterThanOrEqual(4);
    for (const a of magma) {
      const parsed = parseBreathWeaponEffect(a.html);
      expect(parsed, a.actor).not.toBeNull();
      expect(parsed.damage.map((d) => d.type), a.actor).toEqual(['fire', 'bludgeoning']);
      expect(parsed.rechargeFormula, a.actor).toBe('1d4');
    }
  });

  it('every text that parsed before still parses to the same first-term result; only a recharge may be newly found', () => {
    let checked = 0;
    for (const a of actions) {
      const before = legacyParse(a.html);
      if (!before) continue;
      checked++;
      const after = parseBreathWeaponEffect(a.html);
      expect(after, `${a.actor} / ${a.name}`).not.toBeNull();
      const { rechargeFormula, ...rest } = after;
      const { rechargeFormula: oldRecharge, ...oldRest } = before;
      expect(rest, `${a.actor} / ${a.name}`).toMatchObject(oldRest);
      expect(rest.damage[0], `${a.actor} / ${a.name}`).toEqual({ formula: before.damageFormula, type: before.damageType });
      if (oldRecharge !== null) expect(rechargeFormula, `${a.actor} / ${a.name}`).toBe(oldRecharge);
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('lists exactly which texts newly parse (the audit; update only by reviewing the diff)', () => {
    const newly = [...new Set(actions
      .filter((a) => !legacyParse(a.html) && parseBreathWeaponEffect(a.html))
      .map((a) => `${a.name} :: ${parseBreathWeaponEffect(a.html).damage.map((d) => `${d.formula} ${d.type}`).join(' + ')}`))].sort();
    expect(newly).toEqual([
      'Pyroclastic Breath :: 10d6 fire + 5d12 bludgeoning',
      'Pyroclastic Breath :: 11d6 fire + 6d12 bludgeoning',
      'Pyroclastic Breath :: 5d6 fire + 3d12 bludgeoning',
      'Pyroclastic Breath :: 7d6 fire + 4d12 bludgeoning',
    ]);
  });

  it('lists the already-parsing breaths that now roll more than their first term (an under-damage fix)', () => {
    const multi = [...new Set(actions
      .filter((a) => legacyParse(a.html) && parseBreathWeaponEffect(a.html).damage.length > 1)
      .map((a) => `${a.actor} / ${a.name}`))].sort();
    expect(multi).toMatchInlineSnapshot(`
      [
        "Animated Dragonstorm / Channel Dragonstorm",
        "Calathgar / Seed Spray",
        "Demongate Colossus / Corrupted Radiant Blast",
        "Dreshkan / Needle Spray",
        "Equendia / Frozen Breath",
        "Excorion Paragon / Blinding Bile",
        "Gerhard Pendergrast / Shoddy Blunderbuss",
        "Ghalzarokh / Abyssal Spew",
        "Ice Mephit / Breath Weapon",
        "Ice Mummy / Frozen Breath",
        "Khisisi (7-8) / Sandstorm Wrath",
        "Lesser Manifestation Of Dahak / Breath Weapon",
        "Manifestation Of Dahak / Dragonstorm Breath",
        "Mephit Swarm (5-6) / Breath Weapon",
        "Mephit Swarm (7-8) / Breath Weapon",
        "Mummy Pharaoh / Sandstorm Wrath",
        "Mummy Prophet Of Set / Breath of Sand",
        "Sedacthy Speaker / Painful Cry",
        "Shadow Worm / Breath Weapon",
        "Sordesdaemon / Retch of Foulness",
        "Torgral / Abyssal Spew",
        "Veshumirix / Breath Weapon",
        "Vloriak / Spew Rusted Shards",
        "Warden of Peaks and Skies / Crystal Exhalation",
      ]
    `);
  });
});
