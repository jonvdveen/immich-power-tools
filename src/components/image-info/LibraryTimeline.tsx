import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";

import { ASSET_THUMBNAIL_PATH } from "@/config/routes";
import API from "@/lib/api";

/**
 * The whole library, month by month, with a date scrubber — the same shape as
 * Immich's own timeline because it is driven by Immich's own timeline API:
 *
 *   GET /timeline/buckets          one row per month, with a count
 *   GET /timeline/bucket?timeBucket=…   that month's assets, columnar
 *
 * Counts arrive up front, so every month's height can be computed before a
 * single thumbnail is fetched. That is what makes this work at 100,000 photos:
 * the scroll bar is the right length immediately, the scrubber maps position to
 * date honestly, and only the months you can actually see are ever loaded.
 *
 * Virtualisation happens at TWO levels, and both are needed. Months far from
 * the viewport are unloaded, leaving their placeholder height behind — without
 * that, scrubbing from 2026 to 2008 leaves every month in between mounted. But
 * a month is not a bounded unit: one heavy month (a wedding, a three-week trip)
 * can hold thousands of photos, so within each month only the ROWS near the
 * viewport are rendered. Measured on this library, month-level alone mounted
 * 3,204 <img> nodes to show about 50.
 */

const CELL = 104;
const GAP = 6;
const HEADER_H = 32;
const ROW = CELL + GAP;
/** Months fetched beyond the viewport, above and below, so the next one is ready. */
const OVERSCAN_MONTHS = 1;
/** Extra pixels of grid rendered beyond the viewport, above and below. */
const OVERSCAN_PX = 400;
/** Least vertical space, in pixels, between two year labels on the rail. */
const TICK_GAP = 12;
/** Page chrome below the scroll box: <main>'s 56px bottom margin plus this
 *  page's own 16px bottom padding. Measured rather than guessed at, because a
 *  viewport-relative height here was what made <main> overflow and put a
 *  second scroll bar beside this one. */
const BOTTOM_GUTTER = 72;

interface IBucket {
  timeBucket: string;
  count: number;
}

interface IPlaced extends IBucket {
  top: number;
  height: number;
  rows: number;
  label: string;
  year: string;
}

/** Immich returns a bucket's assets columnar — arrays, not objects. */
interface IBucketAssets {
  id: string[];
  isImage?: boolean[];
}

const monthLabel = (bucket: string) => {
  const d = new Date(`${bucket}T00:00:00`);
  return isNaN(d.getTime())
    ? bucket
    : d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
};

export default function LibraryTimeline() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);

  const [buckets, setBuckets] = useState<IBucket[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cols, setCols] = useState(0);
  const [viewportH, setViewportH] = useState(0);
  const [railH, setRailH] = useState(0);
  const [boxH, setBoxH] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [loaded, setLoaded] = useState<Record<string, string[]>>({});
  const [focused, setFocused] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubLabel, setScrubLabel] = useState<{ y: number; text: string } | null>(null);

  const inFlight = useRef<Set<string>>(new Set());
  /** Geometry as of the last render, for the scroll handler — which is created
   *  once and would otherwise close over the first render's values. */
  const geomRef = useRef<{ placed: IPlaced[]; cols: number }>({ placed: [], cols: 0 });
  /** What the reader is actually looking at, as month + index of the photo at
   *  the top. Deliberately geometry-free: a pixel offset means nothing once the
   *  column count changes, but "the 340th photo of March 2019" survives it. */
  const anchorRef = useRef<{ bucket: string; photoIndex: number } | null>(null);
  const prevCols = useRef(0);
  /** Mirrors `loaded` synchronously. The load effect runs before the state it
   *  set has been applied, so reading `loaded` there can refetch a month that
   *  just arrived, or skip one that was just evicted. */
  const loadedRef = useRef<Record<string, string[]>>({});

  // ── the month index ───────────────────────────────────────────────────────
  useEffect(() => {
    API.get("/api/immich-proxy/timeline/buckets", { visibility: "timeline", withPartners: false })
      .then((rows: IBucket[]) => setBuckets(Array.isArray(rows) ? rows : []))
      .catch((e: any) => setError(e?.error || e?.message || "Could not load the timeline"));
  }, []);

  // ── geometry ──────────────────────────────────────────────────────────────
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth - 24; // room for the scrubber rail
      setCols(Math.max(1, Math.floor((w + GAP) / (CELL + GAP))));
      setViewportH(el.clientHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [buckets]);

  useLayoutEffect(() => {
    const el = railRef.current;
    if (!el) return;
    const measure = () => setRailH(el.clientHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [buckets]);

  // Fill exactly the space left below us, rather than guessing at it with vh.
  // Anything taller makes <main> scroll too, and two scroll bars for one list
  // is the bug this replaced.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let frame = 0;
    const fit = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      setBoxH(Math.max(240, Math.round(window.innerHeight - top - BOTTOM_GUTTER)));
    };
    fit();
    // Once more after paint: removing our own overflow can move us up the page.
    frame = requestAnimationFrame(fit);
    window.addEventListener("resize", fit);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", fit);
    };
  }, [buckets]);

  const { placed, totalHeight } = useMemo(() => {
    if (!buckets || !cols) return { placed: [] as IPlaced[], totalHeight: 0 };
    let top = 0;
    const placed = buckets.map((b) => {
      const rows = Math.max(1, Math.ceil(b.count / cols));
      const height = HEADER_H + rows * ROW;
      const entry: IPlaced = {
        ...b, top, height, rows,
        label: monthLabel(b.timeBucket),
        year: b.timeBucket.slice(0, 4),
      };
      top += height;
      return entry;
    });
    return { placed, totalHeight: top };
  }, [buckets, cols]);

  useLayoutEffect(() => { geomRef.current = { placed, cols }; }, [placed, cols]);

  // ── hold your place across a reflow ───────────────────────────────────────
  // Changing the column count changes every month's height, so the same
  // scrollTop lands on a different year. Put the photo that was at the top
  // back at the top instead.
  useLayoutEffect(() => {
    if (!cols || !placed.length) return;
    if (prevCols.current === cols) return;
    const previous = prevCols.current;
    prevCols.current = cols;
    if (!previous) return; // first layout: nothing to restore to

    const anchor = anchorRef.current;
    const el = scrollRef.current;
    if (!anchor || !el) return;
    const month = placed.find((p) => p.timeBucket === anchor.bucket);
    if (!month) return;

    const row = Math.floor(anchor.photoIndex / cols);
    const top = Math.min(month.top + HEADER_H + row * ROW, Math.max(0, totalHeight - el.clientHeight));
    el.scrollTop = top;
    setScrollTop(top);
  }, [cols, placed, totalHeight]);

  // ── which months to fetch ─────────────────────────────────────────────────
  const visible = useMemo(() => {
    if (!placed.length || !viewportH) return [] as IPlaced[];
    const from = scrollTop;
    const to = scrollTop + viewportH;
    const hit = placed.filter((p) => p.top + p.height > from && p.top < to);
    if (!hit.length) return placed.slice(0, 1);
    const first = placed.indexOf(hit[0]);
    const last = placed.indexOf(hit[hit.length - 1]);
    return placed.slice(Math.max(0, first - OVERSCAN_MONTHS), last + 1 + OVERSCAN_MONTHS);
  }, [placed, scrollTop, viewportH]);

  // ── load what is visible, drop what is not ────────────────────────────────
  useEffect(() => {
    const wanted = new Set(visible.map((v) => v.timeBucket));

    for (const v of visible) {
      if (loadedRef.current[v.timeBucket] || inFlight.current.has(v.timeBucket)) continue;
      inFlight.current.add(v.timeBucket);
      API.get("/api/immich-proxy/timeline/bucket", {
        visibility: "timeline",
        withPartners: false,
        timeBucket: v.timeBucket,
      })
        .then((res: IBucketAssets) => {
          loadedRef.current = { ...loadedRef.current, [v.timeBucket]: res?.id ?? [] };
          setLoaded(loadedRef.current);
        })
        .catch(() => {
          // Leave it unloaded — the placeholder keeps its height and the next
          // scroll past will try again.
        })
        .finally(() => inFlight.current.delete(v.timeBucket));
    }

    // Evict anything well outside the window so a long scrub doesn't leave
    // tens of thousands of ids retained.
    const keys = Object.keys(loadedRef.current);
    if (keys.length > wanted.size + 6) {
      const next: Record<string, string[]> = {};
      for (const k of keys) if (wanted.has(k)) next[k] = loadedRef.current[k];
      loadedRef.current = next;
      setLoaded(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const rafRef = useRef<number | null>(null);
  const onScroll = useCallback(() => {
    if (rafRef.current != null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const el = scrollRef.current;
      if (!el) return;
      const top = el.scrollTop;
      setScrollTop(top);

      const { placed: p, cols: c } = geomRef.current;
      if (!c) return;
      const m = p.find((x) => top >= x.top && top < x.top + x.height);
      if (m) {
        const row = Math.max(0, Math.floor((top - m.top - HEADER_H) / ROW));
        anchorRef.current = { bucket: m.timeBucket, photoIndex: row * c };
      }
    });
  }, []);
  useEffect(() => () => { if (rafRef.current != null) cancelAnimationFrame(rafRef.current); }, []);

  // ── the scrubber ──────────────────────────────────────────────────────────
  // Everything on the rail is expressed against maxScroll, not totalHeight, so
  // that a tick, the position marker and the month bubble all mean the same
  // thing: the scroll offset you land on when you click there.
  const maxScroll = Math.max(1, totalHeight - viewportH);
  const monthAt = useCallback(
    (offset: number) => placed.find((p) => offset >= p.top && offset < p.top + p.height),
    [placed]
  );

  /** Year ticks, positioned by where that year's first month actually sits —
   *  not evenly spaced, because a year you shot 8,000 photos in deserves more
   *  of the rail than one you shot 200 in. The cost of honest positioning is
   *  that thin years bunch, so labels that would collide are thinned to a tick
   *  mark; four overlapping labels read as a smear, not as detail. */
  const yearTicks = useMemo(() => {
    const seen = new Set<string>();
    const firsts = placed.filter((p) => (seen.has(p.year) ? false : (seen.add(p.year), true)));
    let lastLabelY = -Infinity;
    return firsts.map((p) => {
      const pct = Math.min(1, p.top / maxScroll) * 100;
      const y = (pct / 100) * railH;
      const label = railH > 0 && y - lastLabelY >= TICK_GAP;
      if (label) lastLabelY = y;
      return { year: p.year, pct, label };
    });
  }, [placed, maxScroll, railH]);

  const scrubTo = useCallback((clientY: number) => {
    const rail = railRef.current;
    const el = scrollRef.current;
    if (!rail || !el) return;
    const rect = rail.getBoundingClientRect();
    const pct = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
    const at = pct * maxScroll;
    el.scrollTop = at;
    const month = monthAt(at) ?? placed[0];
    if (month) setScrubLabel({ y: pct * rect.height, text: month.label });
  }, [maxScroll, monthAt, placed]);

  // ── keyboard ──────────────────────────────────────────────────────────────
  // Crossing this library by wheel is roughly 11,600 notches, so until now the
  // rail was the only practical way to move and it was mouse-only.
  const scrollBy = useCallback((delta: number) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = Math.min(maxScroll, Math.max(0, el.scrollTop + delta));
  }, [maxScroll]);

  const jumpMonth = useCallback((dir: 1 | -1) => {
    const el = scrollRef.current;
    if (!el || !placed.length) return;
    const here = placed.findIndex((p) => el.scrollTop >= p.top && el.scrollTop < p.top + p.height);
    const at = here === -1 ? 0 : here;
    // Going up from the middle of a month lands on that month's own header
    // first — the same courtesy a music player pays the current track.
    const midMonth = el.scrollTop > placed[at].top + 4;
    const target = dir === -1 && midMonth ? at : Math.min(placed.length - 1, Math.max(0, at + dir));
    el.scrollTop = Math.min(maxScroll, placed[target].top);
  }, [placed, maxScroll]);

  const onKeyDown = useCallback((ev: React.KeyboardEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    const page = el.clientHeight * 0.9;
    switch (ev.key) {
      case "Home": el.scrollTop = 0; break;
      case "End": el.scrollTop = maxScroll; break;
      case "PageDown": scrollBy(page); break;
      case "PageUp": scrollBy(-page); break;
      case " ": scrollBy(ev.shiftKey ? -page : page); break;
      case "ArrowDown":
        if (ev.shiftKey) jumpMonth(1); else scrollBy(ROW);
        break;
      case "ArrowUp":
        if (ev.shiftKey) jumpMonth(-1); else scrollBy(-ROW);
        break;
      default:
        return; // not ours — let the browser have it
    }
    ev.preventDefault();
  }, [maxScroll, scrollBy, jumpMonth]);

  useEffect(() => {
    if (!scrubbing) return;
    const move = (ev: PointerEvent) => scrubTo(ev.clientY);
    const up = () => { setScrubbing(false); setScrubLabel(null); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [scrubbing, scrubTo]);

  const currentMonth = monthAt(scrollTop + 1);

  if (error) return <p className="p-8 text-center text-sm text-destructive">{error}</p>;
  if (!buckets) {
    return <div className="grid h-64 place-items-center"><Loader2 className="animate-spin text-muted-foreground" /></div>;
  }
  if (!buckets.length) {
    return <p className="p-8 text-center text-sm text-muted-foreground">No photos in your timeline.</p>;
  }

  const total = buckets.reduce((s, b) => s + b.count, 0);
  const renderFrom = scrollTop - OVERSCAN_PX;
  const renderTo = scrollTop + viewportH + OVERSCAN_PX;

  return (
    <div className="relative">
      <div className="mb-2 flex items-baseline gap-3 px-1 text-xs text-muted-foreground">
        <span className="tabular-nums">{total.toLocaleString()} photos</span>
        <span>·</span>
        <span className="tabular-nums">{buckets.length} months</span>
        {focused && (
          <span className="hidden text-[10px] text-muted-foreground/70 md:inline">
            ↑↓ row · ⇧↑↓ month · PgUp/PgDn page · Home/End ends
          </span>
        )}
        {currentMonth && <span className="ml-auto font-medium text-foreground">{currentMonth.label}</span>}
      </div>

      <div
        ref={scrollRef}
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        tabIndex={0}
        role="region"
        aria-label="Library timeline"
        style={{ height: boxH || undefined }}
        className="no-native-scrollbar relative min-h-[240px] overflow-y-auto overscroll-contain rounded-lg border bg-card/40 pr-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <div style={{ height: totalHeight }} className="relative">
          {visible.map((m) => {
            const ids = loaded[m.timeBucket];
            const gridTop = m.top + HEADER_H;
            // A month kept only for prefetch draws nothing but its header.
            const offscreen = m.top + m.height <= renderFrom || m.top >= renderTo;
            const clamp = (r: number) => Math.max(0, Math.min(m.rows - 1, r));
            const firstRow = clamp(Math.floor((renderFrom - gridTop) / ROW));
            const lastRow = clamp(Math.floor((renderTo - gridTop) / ROW));
            const start = firstRow * cols;
            const end = Math.min(m.count, (lastRow + 1) * cols);

            return (
              <div key={m.timeBucket} style={{ position: "absolute", top: m.top, left: 0, right: 0, height: m.height }}>
                <h3 className="sticky top-0 z-[1] flex items-baseline gap-2 bg-gradient-to-b from-background to-background/0 px-2 pb-1 pt-1.5 text-xs font-semibold">
                  {m.label}
                  <span className="text-[10px] font-normal tabular-nums text-muted-foreground">{m.count}</span>
                </h3>
                {!offscreen && (
                  <div
                    className="grid gap-1.5 px-2"
                    style={{
                      position: "absolute",
                      top: HEADER_H + firstRow * ROW,
                      left: 0,
                      right: 0,
                      gridTemplateColumns: `repeat(${cols}, ${CELL}px)`,
                    }}
                  >
                    {ids
                      ? ids.slice(start, end).map((id) => (
                          <Link key={id} href={`/assets/image-info/${id}`} className="group">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={ASSET_THUMBNAIL_PATH(id)}
                              alt=""
                              loading="lazy"
                              decoding="async"
                              style={{ width: CELL, height: CELL }}
                              className="rounded border bg-muted object-cover transition-all group-hover:border-primary group-hover:opacity-85"
                            />
                          </Link>
                        ))
                      : Array.from({ length: Math.max(0, end - start) }).map((_, i) => (
                          <div
                            key={i}
                            style={{ width: CELL, height: CELL }}
                            className="animate-pulse rounded border bg-muted/50"
                          />
                        ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

      </div>

      {/* ── date scrubber ──
          Overlaid on the scroll container rather than inside it: a sticky,
          floated child of a scrolling element fights the layout engine, and
          this needs to sit still while its neighbour moves. */}
      <div
        ref={railRef}
        className="absolute bottom-0 right-0 w-6 cursor-ns-resize select-none rounded-r-lg bg-gradient-to-l from-background/90 to-transparent"
        style={{ top: "1.75rem" }}
        onPointerDown={(ev) => {
          ev.preventDefault();
          setScrubbing(true);
          scrubTo(ev.clientY);
        }}
        onPointerMove={(ev) => {
          if (scrubbing) return;
          const rect = ev.currentTarget.getBoundingClientRect();
          const pct = Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height));
          const month = monthAt(pct * maxScroll);
          if (month) setScrubLabel({ y: ev.clientY - rect.top, text: month.label });
        }}
        onPointerLeave={() => { if (!scrubbing) setScrubLabel(null); }}
      >
        {yearTicks.map((t) =>
          t.label ? (
            <span
              key={t.year}
              className="pointer-events-none absolute right-1 -translate-y-1/2 text-[9px] tabular-nums text-muted-foreground"
              style={{ top: `${t.pct}%` }}
            >
              {t.year}
            </span>
          ) : (
            <span
              key={t.year}
              title={t.year}
              className="pointer-events-none absolute right-1.5 h-px w-1.5 -translate-y-1/2 rounded bg-muted-foreground/50"
              style={{ top: `${t.pct}%` }}
            />
          )
        )}
        <span
          className="pointer-events-none absolute right-0 h-0.5 w-4 rounded bg-primary transition-[top] duration-75"
          style={{ top: `${Math.min(100, (scrollTop / maxScroll) * 100)}%` }}
        />
        {scrubLabel && (
          <span
            className="pointer-events-none absolute right-7 z-10 -translate-y-1/2 whitespace-nowrap rounded bg-foreground px-2 py-1 text-[11px] font-medium text-background shadow"
            style={{ top: scrubLabel.y }}
          >
            {scrubLabel.text}
          </span>
        )}
      </div>
    </div>
  );
}
