/**
 * #1424: the thin Foundry adapter around `light-model.mjs`. It reads a Scene
 * (ambient lights, the baseline darkness, token lights, darkness spell
 * Regions) into the model's plain `sources`, and exposes the single
 * `visibilityBetween(combat, observerToken, targetToken)` entry point every
 * consumer uses. Everything here degrades to "clear" / "no facts" on a read
 * failure (the model never blocks a turn), and the world setting
 * `lightAffectsVisibility` switches the whole feature off.
 *
 * What a darkness spell area looks like is captured in
 * docs/superpowers/notes/2026-12-02-darkness-area-origin-flags.md: a Region
 * with `flags.pf2e.origin = { name, traits[], castRank, rollOptions[], type,
 * uuid, actor }` and a `testPoint`.
 *
 * Needs live verification (not checkable offline): that v14's
 * AmbientLight config keeps `config.bright/dim` in scene distance units and
 * marks darkness with `config.negative` (v12+) or a negative `luminosity`
 * (older), that `scene.environment.globalLight` has the `{enabled, darkness:
 * {min,max}}` shape read below, and the AmbientLightConfig sheet markup the
 * flag fields are injected into.
 */
import { lightAt, sensesOf, visibilityOf, normalizeLightFlags, obscuringVisibility, mutualConcealment, worseVisibility } from "./light-model.mjs";
import { obscuringCloudsAt, concealingZonesAt } from "./obscuring-zones.mjs";
import { counteractRank } from "./counteract.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const LIGHT_VISIBILITY_SETTING = "lightAffectsVisibility";

const RANK_OPTION = /^origin:item:rank:(\d+)$/;
const listOf = (collection) => Array.from(collection?.contents ?? collection ?? []);
const loggedOnce = new Set();

function logOnce(key, ...args) {
  if (loggedOnce.has(key)) return;
  loggedOnce.add(key);
  console.warn(`${MODULE_ID} | #1424:`, ...args);
}

/** The world setting; on unless explicitly switched off (unreadable = on). */
export function lightVisibilityEnabled() {
  try {
    return globalThis.game?.settings?.get?.(MODULE_ID, LIGHT_VISIBILITY_SETTING) !== false;
  } catch {
    return true;
  }
}

/**
 * The rank a spell area was cast at: the origin's `castRank`, else the
 * `origin:item:rank:N` roll option, else the spell item's level (a spell's
 * counteract rank is its rank, which is its level), else `null`.
 */
export function originRank(origin, item) {
  if (Number.isFinite(origin?.castRank)) return counteractRank({ rank: origin.castRank });
  for (const option of origin?.rollOptions ?? []) {
    const m = RANK_OPTION.exec(option);
    if (m) return counteractRank({ rank: Number(m[1]) });
  }
  const level = item?.system?.level?.value ?? item?.level;
  return Number.isFinite(level) ? counteractRank({ rank: level }) : null;
}

function resolveSync(uuid) {
  try {
    return typeof globalThis.fromUuidSync === "function" && uuid ? (globalThis.fromUuidSync(uuid) ?? null) : null;
  } catch {
    return null;
  }
}

/** The module's own flags on a document (`flags[MODULE_ID]`). */
const moduleFlags = (doc) => doc?.flags?.[MODULE_ID] ?? null;

function pixelsPerUnit(scene) {
  const size = Number(scene?.grid?.size);
  const distance = Number(scene?.grid?.distance);
  return Number.isFinite(size) && Number.isFinite(distance) && size > 0 && distance > 0 ? size / distance : 1;
}

function baselineSource(scene) {
  const env = scene?.environment;
  const level = Number(env?.darknessLevel ?? scene?.darkness);
  if (!Number.isFinite(level)) return null;
  const g = env?.globalLight;
  const min = Number(g?.darkness?.min ?? 0);
  const max = Number(g?.darkness?.max ?? 1);
  const globallyLit = g?.enabled === true && level >= min && level <= max;
  return { kind: "baseline", darkness: globallyLit ? 0 : level };
}

function ambientLightSource(doc, ppu) {
  if (!doc || doc.hidden === true) return null;
  const cfg = doc.config;
  const x = Number(doc.x);
  const y = Number(doc.y);
  const bright = Number(cfg?.bright);
  const dim = Number(cfg?.dim);
  const luminosity = Number(cfg?.luminosity);
  if (!cfg || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(bright) || !Number.isFinite(dim) || !Number.isFinite(luminosity)) {
    logOnce(`light:${doc.id}`, `skipping an ambient light I cannot read (${doc.id ?? "?"})`);
    return null;
  }
  const negative = cfg.negative === true || luminosity < 0;
  if (!negative && luminosity === 0) return null; // coloration only
  const { magical, rank } = normalizeLightFlags(moduleFlags(doc));
  return {
    kind: negative ? "darkness" : "light",
    center: { x, y },
    brightRadius: bright * ppu,
    dimRadius: dim * ppu,
    magical,
    rank,
    origin: "light",
    ref: doc,
  };
}

function tokenLightSource(token, scene, ppu) {
  const bright = Number(token?.light?.bright);
  const dim = Number(token?.light?.dim);
  if (!(bright > 0 || dim > 0) || token?.hidden === true || token?.light?.negative === true) return null;
  const c = tokenPoint(scene, token);
  if (!c) return null;
  // Token lights (a carried torch, the Light spell's TokenLight) carry no
  // Magical flag, so they are non-magical: a Light cantrip never beats
  // magical darkness here.
  return { kind: "light", center: { x: c.x, y: c.y }, brightRadius: bright * ppu, dimRadius: dim * ppu, magical: false, rank: null, origin: "token", ref: token };
}

function regionDarknessSource(region) {
  const origin = region?.flags?.pf2e?.origin;
  if (!origin || !Array.isArray(origin.traits) || !origin.traits.includes("darkness")) return null;
  if (origin.type !== undefined && origin.type !== "spell") return null;
  if (typeof region.testPoint !== "function") return null;
  const actor = resolveSync(origin.actor);
  const item = actor ? (resolveSync(origin.uuid) ?? actor.items?.get?.(String(origin.uuid ?? "").split(".").pop()) ?? null) : null;
  return {
    kind: "darkness",
    contains: (point) => Boolean(region.testPoint(point)),
    magical: true,
    rank: originRank(origin, item),
    origin: "region",
    name: origin.name ?? region.name ?? "magical darkness",
    ref: region,
  };
}

/**
 * Every light source on `scene`, as `light-model` sources: the baseline, each
 * ambient light (negative luminosity = darkness; Magical/Rank module flags),
 * token lights and darkness spell Regions. Unreadable pieces are skipped and
 * logged once; never throws.
 */
export function readLightSources(scene) {
  const sources = [];
  if (!scene) return sources;
  const ppu = pixelsPerUnit(scene);
  const attempt = (label, fn) => {
    try {
      const s = fn();
      if (s) sources.push(s);
    } catch (err) {
      logOnce(`${label}:${err?.message}`, `skipping an unreadable ${label}:`, err?.message ?? err);
    }
  };
  attempt("scene darkness", () => baselineSource(scene));
  for (const doc of listOf(scene.lights)) attempt("ambient light", () => ambientLightSource(doc, ppu));
  for (const t of listOf(scene.tokens)) attempt("token light", () => tokenLightSource(t, scene, ppu));
  for (const r of listOf(scene.regions)) attempt("spell area", () => regionDarknessSource(r));
  return sources;
}

/** Centre of a token document in scene pixels (`null` when unreadable). */
export function tokenPoint(scene, token) {
  const size = Number(scene?.grid?.size) || 100;
  const x = Number(token?.x);
  const y = Number(token?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const w = Number(token.width) || 1;
  const h = Number(token.height) || 1;
  return { x: x + (w * size) / 2, y: y + (h * size) / 2, elevation: Number(token.elevation) || 0 };
}

/** `lightAt` over everything on the scene. */
export function lightAtPoint(scene, point) {
  return lightAt(readLightSources(scene), point);
}

/**
 * What `observerToken` makes of `targetToken`: "clear" | "concealed" |
 * "hidden". Per observer, never a token condition. Clear with the setting
 * off, for the same token, or on any unreadable scene/token/actor.
 */
export function visibilityBetween(combat, observerToken, targetToken) {
  try {
    if (!lightVisibilityEnabled()) return "clear";
    if (!observerToken || !targetToken || observerToken === targetToken) return "clear";
    const scene = combat?.scene ?? observerToken.parent ?? null;
    if (!scene) return "clear";
    const from = tokenPoint(scene, observerToken);
    const to = tokenPoint(scene, targetToken);
    if (!from || !to) return "clear";
    const sources = readLightSources(scene);
    const observerSenses = sensesOf(observerToken.actor);
    let light = visibilityOf({
      observerSenses,
      observerLight: lightAt(sources, from),
      targetLight: lightAt(sources, to),
    });
    // #1774: obscuring clouds (Ink Cloud) can only make it worse; an error
    // reading them leaves the light result.
    try {
      const cloud = obscuringVisibility({
        observerPreciseNonVisual: observerSenses.preciseNonVisual,
        observerClouds: obscuringCloudsAt(scene, from),
        targetClouds: obscuringCloudsAt(scene, to),
      });
      light = worseVisibility(light, cloud);
    } catch (err) {
      logOnce(`cloud:${err?.message}`, "could not read obscuring clouds, using the light result:", err?.message ?? err);
    }
    // #1965: Sanguine Rain conceals same-zone creatures from one another.
    try {
      const mutual = mutualConcealment({
        observerPreciseNonVisual: observerSenses.preciseNonVisual,
        observerZones: concealingZonesAt(scene, from),
        targetZones: concealingZonesAt(scene, to),
      });
      return worseVisibility(light, mutual);
    } catch (err) {
      logOnce(`conceal:${err?.message}`, "could not read concealing zones, using the result so far:", err?.message ?? err);
      return light;
    }
  } catch (err) {
    logOnce(`vis:${err?.message}`, "could not read light, treating as clear:", err?.message ?? err);
    return "clear";
  }
}

/** `{ light, magical }` for the square a token stands in, or `null` (setting
 * off, unreadable). */
export function lightFactsFor(scene, token) {
  try {
    if (!lightVisibilityEnabled() || !scene || !token) return null;
    const p = tokenPoint(scene, token);
    if (!p) return null;
    const { level, magical } = lightAt(readLightSources(scene), p);
    return { light: level, magical };
  } catch (err) {
    logOnce(`facts:${err?.message}`, "could not read light facts:", err?.message ?? err);
    return null;
  }
}

/**
 * #1424: the `withLightFacts` input for `mover`'s turn: the mover's own
 * square and, per opponent combatant, that opponent's square and both views.
 * `null` with the setting off or on any failure (candidates then carry no
 * light fields).
 */
export function movementLightFacts(combat, mover, opponents) {
  try {
    if (!lightVisibilityEnabled()) return null;
    const scene = combat?.scene;
    const self = lightFactsFor(scene, mover?.token);
    if (!self) return null;
    const foes = {};
    for (const o of opponents ?? []) {
      const theirs = lightFactsFor(scene, o?.token);
      if (!theirs) continue;
      foes[o.id] = {
        foeLight: theirs.light,
        foeMagical: theirs.magical,
        myViewOfFoe: visibilityBetween(combat, mover.token, o.token),
        foeViewOfMe: visibilityBetween(combat, o.token, mover.token),
      };
    }
    return { self, foes };
  } catch (err) {
    logOnce(`movefacts:${err?.message}`, "could not build light facts:", err?.message ?? err);
    return null;
  }
}

/** Magical-darkness ambient lights covering `point`: the model's own
 * `darkness` sources that came from a GM-placed light (spell Regions keep
 * their DC logic in magical-darkness.mjs). */
export function flaggedDarknessLightsAt(scene, point) {
  return readLightSources(scene).filter((s) => {
    if (s.kind !== "darkness" || s.origin !== "light" || !s.magical) return false;
    return lightAt([s], point).level === "dark";
  });
}

/**
 * The ambient-light config sheet hook body: inject a Magical checkbox and a
 * Rank number (only shown while Magical is ticked) named after the module
 * flags, so the sheet's own form submit persists them. `root` is the sheet's
 * element; `t(key)` localizes. Idempotent; tolerates a missing form.
 */
export function injectLightFlagFields(root, light, t = (k) => k) {
  try {
    const form = root?.querySelector?.("form") ?? (root?.tagName === "FORM" ? root : null) ?? root;
    if (!form?.querySelector || !form.ownerDocument) return;
    if (form.querySelector(`[name="flags.${MODULE_ID}.magical"]`)) return;
    const flags = normalizeLightFlags(light?.flags?.[MODULE_ID] ?? null);
    const doc = form.ownerDocument;
    const group = (labelKey, hintKey, input) => {
      const div = doc.createElement("div");
      div.className = "form-group";
      const label = doc.createElement("label");
      label.textContent = t(labelKey);
      const fields = doc.createElement("div");
      fields.className = "form-fields";
      fields.appendChild(input);
      const hint = doc.createElement("p");
      hint.className = "hint";
      hint.textContent = t(hintKey);
      div.append(label, fields, hint);
      return div;
    };
    const magical = doc.createElement("input");
    magical.type = "checkbox";
    magical.name = `flags.${MODULE_ID}.magical`;
    magical.checked = flags.magical;
    const rank = doc.createElement("input");
    rank.type = "number";
    rank.name = `flags.${MODULE_ID}.rank`;
    rank.min = "0";
    rank.max = "10";
    rank.step = "1";
    if (flags.rank !== null) rank.value = String(flags.rank);
    const magicalGroup = group("PF2EDC.Light.Magical", "PF2EDC.Light.MagicalHint", magical);
    const rankGroup = group("PF2EDC.Light.Rank", "PF2EDC.Light.RankHint", rank);
    rankGroup.hidden = !flags.magical;
    magical.addEventListener("change", () => {
      rankGroup.hidden = !magical.checked;
    });
    const footer = form.querySelector(".form-footer, footer");
    if (footer?.parentNode) {
      footer.parentNode.insertBefore(magicalGroup, footer);
      footer.parentNode.insertBefore(rankGroup, footer);
    } else {
      form.append(magicalGroup, rankGroup);
    }
  } catch (err) {
    logOnce(`inject:${err?.message}`, "could not add the light flag fields:", err?.message ?? err);
  }
}
