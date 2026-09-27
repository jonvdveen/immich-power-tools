/**
 * Shape and aspect-ratio vocabulary, shared by the condition builder, the
 * condition editor and the node summary so all three agree on what "square"
 * means.
 *
 * **Displayed dimensions, not sensor dimensions.** `asset_exif.exifImageWidth`
 * / `exifImageHeight` are what the camera recorded. On a photo carrying a
 * rotate-90 flag they say landscape while the picture is portrait on screen —
 * measured on this instance, one account has 26,518 such assets, about a
 * quarter of its library, which a naive `width > height` classifies backwards.
 *
 * Immich already applies that correction and stores the result on the asset
 * itself, so the ratios here read `asset.width` / `asset.height`. Using its
 * answer rather than re-deriving one also avoids parsing `orientation`, which
 * holds unparseable junk on a handful of rows. The two agree to within 2
 * assets in 26,576 on the library they were checked against.
 *
 * (The existing Resolution condition is unaffected: `LEAST`/`GREATEST` on the
 * two edges gives the same answer whichever way round they are stored.)
 */

export type IAspectShape =
  | "square"
  | "portrait"
  | "landscape"
  | "panoramic"
  | "tall_panoramic";

/** Long edge ÷ short edge at or below this counts as square. A strict 1.0
 *  would miss a 4000×3990 crop that nobody would call anything else. */
export const SQUARE_MAX = 1.05;

/** At or beyond this it stops looking like an ordinary wide shot. 16:9 (1.78)
 *  deliberately stays landscape. */
export const PANORAMA_MIN = 2;

/** Percent either side of a named ratio. Every gap between adjacent names
 *  below is at least 6.7%, so 2% can never make one name match another. */
export const DEFAULT_TOLERANCE_PCT = 2;
/** Floor, because an exact float comparison against a numeric division is a
 *  coin toss — 0% would silently match almost nothing. */
export const MIN_TOLERANCE_PCT = 0.1;
export const MAX_TOLERANCE_PCT = 50;

/**
 * The five shapes are MUTUALLY EXCLUSIVE — every photo with dimensions is in
 * exactly one. A panorama is not also a landscape here; tick both if you want
 * both. The counts then always add up to the library, which they would not if
 * the buckets nested.
 */
export const ASPECT_SHAPES: { value: IAspectShape; label: string; hint: string }[] = [
  { value: "portrait", label: "Portrait", hint: "Taller than wide, up to 2:1" },
  { value: "landscape", label: "Landscape", hint: "Wider than tall, up to 2:1 — panoramas are their own shape" },
  { value: "square", label: "Square", hint: `Within ${Math.round((SQUARE_MAX - 1) * 100)}% of 1:1` },
  { value: "panoramic", label: "Panoramic", hint: `Wider than tall, ${PANORAMA_MIN}:1 or more` },
  { value: "tall_panoramic", label: "Tall panorama", hint: `Taller than wide, ${PANORAMA_MIN}:1 or more` },
];

export const isAspectShape = (v: unknown): v is IAspectShape =>
  typeof v === "string" && ASPECT_SHAPES.some((s) => s.value === v);

/**
 * Named ratios are orientation-agnostic: a 3:2 frame shot in portrait still
 * matches "3:2", because the name describes the shape of the sensor, not
 * which way the camera was held. Combine with a shape condition when you want
 * both.
 */
export const NAMED_RATIOS: { value: string; ratio: number }[] = [
  { value: "1:1", ratio: 1 },
  { value: "5:4", ratio: 5 / 4 },
  { value: "4:3", ratio: 4 / 3 },
  { value: "3:2", ratio: 3 / 2 },
  { value: "16:10", ratio: 16 / 10 },
  { value: "16:9", ratio: 16 / 9 },
  { value: "2:1", ratio: 2 },
  { value: "21:9", ratio: 21 / 9 },
];

export const ratioOf = (name: string): number | undefined =>
  NAMED_RATIOS.find((r) => r.value === name)?.ratio;

export const clampTolerancePct = (value: unknown): number => {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_TOLERANCE_PCT;
  return Math.min(MAX_TOLERANCE_PCT, Math.max(MIN_TOLERANCE_PCT, n));
};

export type IAspectMode = "shape" | "named" | "range";

/**
 * Which of the five shapes a photo is, by its DISPLAYED dimensions. Shares the
 * thresholds above with the workflow condition, so Image Info and a workflow
 * can never disagree about what counts as a panorama.
 */
export function shapeOf(width?: number | null, height?: number | null): IAspectShape | null {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!w || !h) return null;
  const ratio = Math.max(w, h) / Math.min(w, h);
  if (ratio <= SQUARE_MAX) return "square";
  if (ratio >= PANORAMA_MIN) return w > h ? "panoramic" : "tall_panoramic";
  return w > h ? "landscape" : "portrait";
}

/** The closest named ratio within tolerance, or null. */
export function nearestNamedRatio(
  width?: number | null,
  height?: number | null,
  tolerancePct = DEFAULT_TOLERANCE_PCT
): string | null {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!w || !h) return null;
  const ratio = Math.max(w, h) / Math.min(w, h);
  let best: { value: string; delta: number } | null = null;
  for (const r of NAMED_RATIOS) {
    const delta = Math.abs(ratio - r.ratio) / r.ratio;
    if (delta <= tolerancePct / 100 && (!best || delta < best.delta)) best = { value: r.value, delta };
  }
  return best?.value ?? null;
}
