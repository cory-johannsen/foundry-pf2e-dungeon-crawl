/**
 * #4473: TEST/VERIFICATION hook `module.api.testing.buildScratchMagus` (GM only, scratch only). It builds a `zz` character magus on a scratch scene, with the weapons held, the spells prepared and the
 * class feats asked for, so the ops-verifier can drive the Split Spellstrike / Whirlwind Spell reach gate of #4441 from a script. Built on the shared class-builder core (scratch-class-builder.mjs):
 * build strategy B (the #4420 and #4473 probes), ONE `Actor.create` whose items hold the class FIRST and every class feature at or below the level, so no grants run and no dialog opens; the Hybrid
 * Study choice is preset through `flags.pf2e.rulesSelections.hybridStudy`. Magus Spellcasting builds NO spellcasting entry (its rules are empty), so the builder makes one prepared arcane entry itself
 * and writes `system.slots.slotN.prepared` (`[{ id }]`). Spellstrike is charged by default (agent-feature-state.mjs reads "no record" as charged once combat has started), so nothing writes it.
 *
 * Every pack item is resolved BEFORE anything is created; an unknown weapon, spell, feat or Hybrid Study, a feat above the level or a feat that is not a magus class feat refuses with what is allowed.
 * A leaf over the core: imports nothing else but `sluggify`. Imported by module.mjs only, never `dungeon-combat.mjs` (#2388).
 */
import { createScratchClassCore, PACKS, refuse, listOf, MODULE_ID } from "./scratch-class-builder.mjs";
import { sluggify } from "./choice-resolvers.mjs";

export const MAGUS_MAX_PER_SCENE = 3;
export const MIN_LEVEL = 1;
export const MAX_LEVEL = 20;
const CLASS = "magus";
const MAX_WEAPONS = 2;

/** The Hybrid Study choices the #4473 probe listed (the ChoiceSet is a filter on the tag `magus-hybrid-study`, ten classfeatures), and the one used when none is asked for. */
export const HYBRID_STUDIES = Object.freeze(["laughing-shadow", "twisting-tree", "aloof-firmament", "starlit-span", "resurgent-maelstrom", "inexorable-iron", "volatile-spark", "twofold-tine", "sparkling-targe", "unfurling-brocade"]);
export const DEFAULT_HYBRID_STUDY = "inexorable-iron";
/** The flag name of the Hybrid Study's ChoiceSet (`flags.pf2e.rulesSelections.hybridStudy`, the probe). */
export const HYBRID_STUDY_FLAG = "hybridStudy";

/**
 * The class features a build of `level` gets: the class document's own `system.items` map (`{ uuid, name, level }`, the uuid name-based: `Compendium.pf2e.classfeatures.Item.Spellstrike`)
 * filtered to `level <= level`, as `{ pack, slug }` in level order (then name). Pure; an entry that does not read as a compendium uuid is skipped.
 */
export function magusFeatureSpecs(classDoc, level) {
  const out = [];
  for (const entry of Object.values(classDoc?.system?.items ?? {})) {
    if (!(Number(entry?.level) <= level) || typeof entry?.name !== "string") continue;
    const m = /^Compendium\.pf2e\.([^.]+)\.Item\.(.+)$/.exec(String(entry.uuid ?? ""));
    if (!m) continue;
    // the uuid's tail is the pack item's own name; the entry's `name` is a display name (the gunslinger's "Greater Weapon Specialization (Level 15)" is the pack's "Greater Weapon Specialization")
    out.push({ pack: m[1], slug: sluggify(m[2]), level: Number(entry.level) });
  }
  return out.sort((a, b) => a.level - b.level || a.slug.localeCompare(b.slug)).map(({ pack, slug }) => ({ pack, slug }));
}

/** The proficiency rank of the entry: trained, expert at 9 (Expert Spellcaster), master at 17 (Master Spellcaster). */
const spellRankOf = (level) => (level >= 17 ? 3 : level >= 9 ? 2 : 1);

/** The slugs of every magus class feat in the feats pack (for the refusal message); `[]` when the index cannot be read. */
async function defaultMagusFeatSlugs() {
  try {
    const pack = globalThis.game?.packs?.get?.(PACKS.feats);
    const index = await pack.getIndex({ fields: ["system.traits.value", "system.category"] });
    return listOf(index).filter((e) => (e?.system?.category === "class") && Array.from(e?.system?.traits?.value ?? []).includes("magus")).map((e) => sluggify(e.name)).sort();
  } catch {
    return [];
  }
}

const isMagusClassFeat = (source) => source?.type === "feat" && source?.system?.category === "class" && Array.from(source?.system?.traits?.value ?? []).includes("magus");
const isMeleeWeapon = (source) => source?.type === "weapon" && !source?.system?.range && !["firearm", "bow", "crossbow", "sling"].includes(source?.system?.group);
const randomId = () => globalThis.foundry?.utils?.randomID?.() ?? `m${Math.random().toString(36).slice(2, 10)}`;
const allowed = (list) => (list.length ? ` (allowed: ${list.join(", ")})` : "");

/**
 * `deps` = the core's (`isGm`, `getScene`, `partyMemberIds`, `actorNameTaken`, `findPackItem`, `createActor`, `runId`) plus `magusFeatSlugs()` and `randomId()`.
 * `buildScratchMagus(sceneId, { name, level?, cell?, weapons, spells, feats, hybridStudy? })` returns `{ actorId, tokenId }`.
 */
export function createScratchMagusApi(deps = {}) {
  const core = createScratchClassCore(deps);
  const magusFeatSlugs = deps.magusFeatSlugs ?? defaultMagusFeatSlugs;
  const newId = deps.randomId ?? randomId;

  return {
    async buildScratchMagus(sceneId, opts = {}) {
      const scene = core.guardScene(sceneId, opts?.cell, { cellRequired: false });
      const name = opts?.name;
      core.checkName(name);
      const weapons = opts?.weapons;
      const spells = opts?.spells ?? [];
      const feats = opts?.feats ?? [];
      if (!Array.isArray(weapons) || weapons.length < 1 || weapons.length > MAX_WEAPONS || weapons.some((w) => typeof w !== "string" || !w)) throw refuse(`weapons must be 1 or ${MAX_WEAPONS} pack weapon slugs (got ${JSON.stringify(weapons ?? null)})`);
      if (!Array.isArray(spells) || spells.some((s) => typeof s?.slug !== "string" || !s.slug || (s.rank !== undefined && !(Number.isInteger(s.rank) && s.rank >= 1 && s.rank <= 10)))) throw refuse(`spells must be [{ slug, rank? }] with a whole-number rank from 1 to 10 (got ${JSON.stringify(spells)})`);
      if (!Array.isArray(feats) || feats.some((f) => typeof f !== "string" || !f)) throw refuse(`feats must be an array of magus class feat slugs (got ${JSON.stringify(feats)})`);
      const study = opts?.hybridStudy ?? DEFAULT_HYBRID_STUDY;
      if (!HYBRID_STUDIES.includes(study)) throw refuse(`unknown Hybrid Study "${String(study)}"${allowed(HYBRID_STUDIES)}`);
      if (opts?.level !== undefined && (!Number.isInteger(opts.level) || opts.level < MIN_LEVEL || opts.level > MAX_LEVEL)) throw refuse(`level must be a whole number from ${MIN_LEVEL} to ${MAX_LEVEL} (got ${String(opts.level)})`);
      core.preflight({ scene, name, classKey: CLASS, cap: MAGUS_MAX_PER_SCENE, label: "magi" });

      // Every pack item is resolved BEFORE anything is created.
      const featHits = [];
      for (const slug of new Set(feats)) {
        const hit = await core.lookup("feats", slug);
        if (!hit || !isMagusClassFeat(hit.source)) throw refuse(`"${slug}" is not a magus class feat${allowed(await magusFeatSlugs())}`);
        featHits.push({ slug, ...hit, level: Number(hit.source?.system?.level?.value) || 1 });
      }
      const level = opts?.level ?? Math.max(MIN_LEVEL, ...featHits.map((f) => f.level));
      const tooHigh = featHits.find((f) => f.level > level);
      if (tooHigh) throw refuse(`the feat "${tooHigh.slug}" is level ${tooHigh.level}, above the build level ${level}`);

      const weaponHits = [];
      for (const slug of weapons) {
        const hit = await core.lookup("equipment", slug);
        if (!hit || !isMeleeWeapon(hit.source)) throw refuse(`"${slug}" is not a melee weapon in the equipment pack (use its slug, for example "longsword")`);
        weaponHits.push({ slug, ...hit, hands: hit.source?.system?.usage?.value === "held-in-two-hands" ? 2 : 1 });
      }
      if (weaponHits.reduce((sum, w) => sum + w.hands, 0) > 2) throw refuse("the weapons need more than two hands");

      const spellHits = [];
      for (const { slug, rank } of spells) {
        const hit = await core.lookup("spells", slug);
        if (!hit || hit.source?.type !== "spell") throw refuse(`"${slug}" is not a spell in the spells pack (use its slug, for example "fireball")`);
        const own = Number(hit.source?.system?.level?.value) || 1;
        const cantrip = Array.from(hit.source?.system?.traits?.value ?? []).includes("cantrip");
        if (!cantrip && rank !== undefined && rank < own) throw refuse(`"${slug}" is a rank ${own} spell and cannot be prepared at rank ${rank}`);
        spellHits.push({ slug, ...hit, own, rank: cantrip ? 0 : rank ?? own });
      }

      const classHit = await core.lookup("classes", CLASS);
      if (!classHit?.source) throw refuse(`the classes pack item "${CLASS}" was not found (or is ambiguous)`);
      const featureSpecs = magusFeatureSpecs(classHit.source, level);
      const features = await core.resolveItems(featureSpecs);
      const studyHit = await core.lookup("classfeatures", study);
      if (!studyHit?.uuid) throw refuse(`the classfeatures pack item "${study}" was not found (or is ambiguous)`);

      const sceneId2 = scene.id;
      const items = [core.copyItem({ source: classHit.source, uuid: classHit.uuid, sceneId: sceneId2 })];
      for (const { pack, slug } of featureSpecs) {
        const { uuid, source } = features.get(`${pack}:${slug}`);
        items.push(core.copyItem({ source, uuid, sceneId: sceneId2, selections: slug === "hybrid-study" ? { [HYBRID_STUDY_FLAG]: studyHit.uuid } : null }));
      }
      for (const f of featHits) items.push(core.copyItem({ source: f.source, uuid: f.uuid, sceneId: sceneId2 }));
      for (const w of weaponHits) {
        const copy = core.copyItem({ source: w.source, uuid: w.uuid, sceneId: sceneId2 });
        copy.system = { ...(copy.system ?? {}), equipped: { ...(copy.system?.equipped ?? {}), carryType: "held", handsHeld: w.hands } };
        items.push(copy);
      }

      // The prepared arcane entry (Magus Spellcasting builds none) and its spells, with fresh ids so the slots can name them.
      const entryId = newId();
      const slots = {};
      for (let n = 0; n <= 11; n += 1) slots[`slot${n}`] = { prepared: [], value: 0, max: 0 };
      const spellItems = spellHits.map((h) => {
        const id = newId();
        const copy = core.copyItem({ source: h.source, uuid: h.uuid, sceneId: sceneId2 });
        copy._id = id;
        copy.system = { ...(copy.system ?? {}), location: { ...(copy.system?.location ?? {}), value: entryId, ...(h.rank > h.own ? { heightenedLevel: h.rank } : {}) } };
        const slot = slots[`slot${h.rank}`];
        slot.prepared.push({ id });
        slot.max = slot.prepared.length;
        return copy;
      });
      items.push({
        _id: entryId, name: "Magus Spellcasting", type: "spellcastingEntry", img: "systems/pf2e/icons/default-icons/spellcastingEntry.svg",
        system: { prepared: { value: "prepared", flexible: false }, tradition: { value: "arcane" }, ability: { value: "int" }, proficiency: { value: spellRankOf(level) }, showSlotlessLevels: { value: false }, slots },
        flags: { [MODULE_ID]: { testFixture: { sceneId: sceneId2 } } },
      });
      items.push(...spellItems);

      return core.buildCharacter({ scene, name, level, cell: opts.cell, classKey: CLASS, items });
    },
  };
}
