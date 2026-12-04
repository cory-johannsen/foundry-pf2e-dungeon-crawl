/**
 * #1422: "atop rock or earth" for Crumble ("takes damage from a hostile source
 * while atop rock or earth", Monster Core). The module has no per-square
 * "material" data, so the test is the owner-approved rule (design decision 2):
 * a `stone` or `rubble` terrain Region counts, and so does a square with NO
 * terrain kind at all (a dungeon floor is stone or earth by default; a Region
 * that only carries difficulty, no Terrain kind, does not say otherwise). Any
 * other kind (`water`, `lava`, `chasm`, `climbable`, `ceiling`, `uneven`) means
 * no, and a mixed set containing one is no. A GM overrides a room by drawing a
 * Region over it.
 */
import { terrainAt } from "./terrain.mjs";

const ROCK_OR_EARTH_KINDS = new Set(["stone", "rubble"]);

/**
 * Whether `token` (a token or token-document-like `{x, y, width, height,
 * elevation}`) is atop rock or earth on `scene`. Evaluated at the token's
 * centre and elevation. A missing token is `false`; a scene that cannot be
 * read is treated as plain floor (`true`). Never throws.
 */
export function isAtopRockOrEarth(scene, token) {
  if (!token) return false;
  try {
    const size = scene?.grid?.size ?? 100;
    const point = {
      x: token.x + ((token.width ?? 1) * size) / 2,
      y: token.y + ((token.height ?? 1) * size) / 2,
      elevation: token.elevation ?? 0,
    };
    const { kinds } = terrainAt(scene, point);
    for (const kind of kinds) if (!ROCK_OR_EARTH_KINDS.has(kind)) return false;
    return true;
  } catch (err) {
    console.warn("pf2e-dungeon-crawl | #1422: rock/earth terrain test failed; treating as plain floor:", err?.message ?? err);
    return true;
  }
}
