import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, Grid3x3, ScanText, UserSquare } from "lucide-react";

import { cn } from "@/lib/utils";

export interface IFaceBox {
  id: string;
  personId: string | null;
  personName: string | null;
  sourceType: string;
  isVisible: boolean;
  x1: number; y1: number; x2: number; y2: number;
  refWidth: number; refHeight: number;
}

export interface IOcrBox {
  text: string;
  boxScore: number;
  textScore: number;
  x1: number; y1: number; x2: number; y2: number;
  x3: number; y3: number; x4: number; y4: number;
}

/**
 * The picture, with what the machines saw drawn on top of it.
 *
 * The two overlays arrive in different coordinate systems and are normalised
 * to 0–1 here so one SVG `viewBox="0 0 1 1"` can carry both:
 *
 *   faces — pixels, against the frame the detector ran on (`refWidth`/
 *           `refHeight`), which is not the frame you are looking at
 *   OCR   — already 0–1, and a four-corner QUAD rather than a rectangle,
 *           because text is often photographed at an angle
 *
 * A face frame whose aspect disagrees with the displayed image would draw
 * boxes in the wrong places, so those are dropped rather than shown wrong —
 * measured at 2 assets in 20,817 on this library.
 */
export default function ImageCanvas({
  src, alt, width, height, faces, ocrBoxes, activeFace,
}: {
  src: string;
  alt: string;
  width: number;
  height: number;
  faces: IFaceBox[];
  ocrBoxes: IOcrBox[];
  /** Face id the People list is currently hovering, so its box stands out. */
  activeFace?: string | null;
}) {
  const [showFaces, setShowFaces] = useState(true);
  const [showText, setShowText] = useState(false);
  const [showGrid, setShowGrid] = useState(false);

  const displayAspect = width && height ? width / height : 0;
  // Carry the original index: the People list below is numbered from the same
  // array, and a box labelled 3 has to be the chip labelled 3 even when an
  // earlier face was dropped for having an unusable reference frame.
  const usableFaces = faces
    .map((f, index) => ({ f, index }))
    .filter(({ f }) => {
      if (!f.refWidth || !f.refHeight) return false;
      if (!displayAspect) return true;
      return Math.abs(f.refWidth / f.refHeight - displayAspect) < 0.05;
    });
  const droppedFaces = faces.length - usableFaces.length;

  const toggle = (on: boolean) =>
    cn(
      "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors",
      on ? "border-blue-600 bg-blue-600 text-white" : "text-muted-foreground hover:bg-accent hover:text-foreground"
    );

  return (
    <div className="space-y-2">
      {/* The inner wrapper is `inline-block`, so it shrink-wraps the rendered
          picture exactly — which is the whole trick. The first version gave the
          <img> a full-width box and `object-contain`, so whenever max-height
          clamped it the picture sat letterboxed inside its own element and every
          overlay, pinned to the element rather than the picture, was offset and
          mis-scaled. No object-fit here means box and picture are one rectangle. */}
      <div className="flex justify-center overflow-hidden rounded-lg border bg-black/90">
        <div className="relative inline-block leading-none">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={alt} className="block h-auto max-h-[62vh] w-auto max-w-full" />

          <svg
            viewBox="0 0 1 1"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            {showGrid && (
              <g stroke="white" strokeOpacity={0.35} strokeWidth={0.002}>
                <line x1={1 / 3} y1={0} x2={1 / 3} y2={1} />
                <line x1={2 / 3} y1={0} x2={2 / 3} y2={1} />
                <line x1={0} y1={1 / 3} x2={1} y2={1 / 3} />
                <line x1={0} y1={2 / 3} x2={1} y2={2 / 3} />
              </g>
            )}

            {showText && ocrBoxes.map((b, i) => (
              <polygon
                key={i}
                points={`${b.x1},${b.y1} ${b.x2},${b.y2} ${b.x3},${b.y3} ${b.x4},${b.y4}`}
                fill="rgb(234 179 8)"
                fillOpacity={0.12}
                stroke="rgb(234 179 8)"
                strokeWidth={0.0015}
              />
            ))}

            {showFaces && usableFaces.map(({ f }) => {
              const named = !!f.personName;
              return (
                <rect
                  key={f.id}
                  x={f.x1 / f.refWidth}
                  y={f.y1 / f.refHeight}
                  width={(f.x2 - f.x1) / f.refWidth}
                  height={(f.y2 - f.y1) / f.refHeight}
                  fill="none"
                  stroke={named ? "rgb(34 197 94)" : "rgb(148 163 184)"}
                  strokeWidth={activeFace === f.id ? 0.006 : 0.003}
                  strokeDasharray={named ? undefined : "0.012 0.008"}
                />
              );
            })}
          </svg>

          {/* Numbers, not names: the names are already in the People list below,
              and printing them twice was the redundancy. The number ties a box
              to its entry there. HTML rather than SVG text because a non-uniform
              viewBox would stretch the glyphs along with the picture. */}
          {showFaces && usableFaces.map(({ f, index }) => (
            <span
              key={f.id}
              className={cn(
                "pointer-events-none absolute flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-[9px] font-semibold tabular-nums text-white ring-1 ring-black/40",
                f.personName ? "bg-green-600" : "bg-slate-500",
                activeFace === f.id && "scale-125"
              )}
              style={{ left: `${(f.x1 / f.refWidth) * 100}%`, top: `${(f.y1 / f.refHeight) * 100}%` }}
            >
              {index + 1}
            </span>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button className={toggle(showFaces)} onClick={() => setShowFaces((v) => !v)} disabled={!faces.length}>
          <UserSquare size={13} /> Faces
          <span className="tabular-nums opacity-70">{faces.length}</span>
        </button>
        <button className={toggle(showText)} onClick={() => setShowText((v) => !v)} disabled={!ocrBoxes.length}>
          <ScanText size={13} /> Text
          <span className="tabular-nums opacity-70">{ocrBoxes.length}</span>
        </button>
        <button className={toggle(showGrid)} onClick={() => setShowGrid((v) => !v)}>
          <Grid3x3 size={13} /> Thirds
        </button>
        {droppedFaces > 0 && (
          <span className="text-[10px] text-amber-600 dark:text-amber-500">
            {droppedFaces} face box{droppedFaces === 1 ? "" : "es"} hidden — detected against a
            differently-shaped frame, so their position here would be wrong.
          </span>
        )}
      </div>
    </div>
  );
}

/** Copy-to-clipboard for the long opaque values this page is full of. */
export function CopyValue({ value, className }: { value: string; className?: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <button
      className={cn("group inline-flex min-w-0 max-w-full items-start gap-1 text-left", className)}
      title="Copy"
      onClick={() => {
        navigator.clipboard?.writeText(value).then(() => {
          setDone(true);
          timer.current = setTimeout(() => setDone(false), 1200);
        }).catch(() => { /* clipboard blocked — the value is still on screen */ });
      }}
    >
      {/* Wraps rather than truncates: `truncate` sets white-space:nowrap, whose
          intrinsic width is the whole string — which blew the page open
          sideways at narrow widths, and never actually ellipsised because
          nothing ever constrained it. */}
      <span className="min-w-0 [overflow-wrap:anywhere] font-mono text-xs">{value}</span>
      {done
        ? <Check size={11} className="shrink-0 text-green-600" />
        : <Copy size={11} className="shrink-0 opacity-0 transition-opacity group-hover:opacity-60" />}
    </button>
  );
}
