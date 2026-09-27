import React, { useEffect, useRef, useState } from "react";

/**
 * RGB + luminance histogram, computed in the browser from the preview.
 *
 * Immich does not store one, and asking the server to decode originals just to
 * draw a graph would be absurd — the preview is already being downloaded for
 * the picture above it, so this costs one canvas read.
 *
 * Sampled at 256px on the long edge: a histogram is a shape, and the shape of
 * 65k pixels is indistinguishable from the shape of 12 million.
 */

const SAMPLE_EDGE = 256;
const BINS = 256;

type IChannels = { r: number[]; g: number[]; b: number[]; luma: number[] } | null;

export default function Histogram({ src }: { src: string }) {
  const [data, setData] = useState<IChannels>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"rgb" | "luma">("rgb");
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);

    const img = new Image();
    // Same-origin proxy, so the canvas stays untainted and getImageData works.
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (cancelled) return;
      try {
        const scale = SAMPLE_EDGE / Math.max(img.width, img.height, 1);
        const w = Math.max(1, Math.round(img.width * Math.min(1, scale)));
        const h = Math.max(1, Math.round(img.height * Math.min(1, scale)));
        const c = document.createElement("canvas");
        c.width = w; c.height = h;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        if (!ctx) throw new Error("no 2d context");
        ctx.drawImage(img, 0, 0, w, h);
        const { data: px } = ctx.getImageData(0, 0, w, h);

        const r = new Array(BINS).fill(0);
        const g = new Array(BINS).fill(0);
        const b = new Array(BINS).fill(0);
        const luma = new Array(BINS).fill(0);
        for (let i = 0; i < px.length; i += 4) {
          if (px[i + 3] < 8) continue; // skip transparent padding
          r[px[i]]++; g[px[i + 1]]++; b[px[i + 2]]++;
          // Rec. 601 luma, which is what photo apps show as "Luminosity".
          luma[Math.round(0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2])]++;
        }
        if (!cancelled) setData({ r, g, b, luma });
      } catch (e: any) {
        if (!cancelled) setError(e?.message || "Could not read the image");
      }
    };
    img.onerror = () => { if (!cancelled) setError("Preview could not be loaded"); };
    img.src = src;
    return () => { cancelled = true; };
  }, [src]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !data) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth || 320;
    const cssH = canvas.clientHeight || 90;
    canvas.width = cssW * dpr;
    canvas.height = cssH * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const series = mode === "luma"
      ? [{ v: data.luma, color: "rgba(148,163,184,0.85)" }]
      : [
          { v: data.r, color: "rgba(239,68,68,0.55)" },
          { v: data.g, color: "rgba(34,197,94,0.55)" },
          { v: data.b, color: "rgba(59,130,246,0.55)" },
        ];

    // Clip the tail: one blown-out spike at 0 or 255 otherwise flattens
    // everything else into the baseline. 99.5th percentile of bin heights.
    const all = series.flatMap((s) => s.v).slice().sort((a, b) => a - b);
    const peak = all[Math.floor(all.length * 0.995)] || Math.max(...all, 1);

    for (const s of series) {
      ctx.beginPath();
      ctx.moveTo(0, cssH);
      for (let i = 0; i < BINS; i++) {
        const x = (i / (BINS - 1)) * cssW;
        const y = cssH - Math.min(1, s.v[i] / peak) * (cssH - 2);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(cssW, cssH);
      ctx.closePath();
      ctx.fillStyle = s.color;
      ctx.fill();
    }
  }, [data, mode]);

  const clipped = data
    ? {
        shadows: data.luma[0] / Math.max(1, data.luma.reduce((a, b) => a + b, 0)),
        highlights: data.luma[255] / Math.max(1, data.luma.reduce((a, b) => a + b, 0)),
      }
    : null;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Histogram</span>
        <div className="flex gap-1">
          {(["rgb", "luma"] as const).map((m) => (
            <button
              key={m}
              className={`rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wide transition-colors ${
                mode === m ? "bg-blue-600 text-white" : "text-muted-foreground hover:bg-accent"
              }`}
              onClick={() => setMode(m)}
            >
              {m}
            </button>
          ))}
        </div>
      </div>
      <div className="relative h-[90px] w-full overflow-hidden rounded-md border bg-muted/30">
        <canvas ref={canvasRef} className="h-full w-full" />
        {!data && !error && (
          <span className="absolute inset-0 grid place-items-center text-[11px] text-muted-foreground">
            reading pixels…
          </span>
        )}
        {error && (
          <span className="absolute inset-0 grid place-items-center px-2 text-center text-[11px] text-muted-foreground">
            {error}
          </span>
        )}
      </div>
      {clipped && (clipped.shadows > 0.005 || clipped.highlights > 0.005) && (
        <p className="text-[10px] tabular-nums text-muted-foreground">
          {clipped.shadows > 0.005 && <>Clipped shadows {(clipped.shadows * 100).toFixed(1)}%. </>}
          {clipped.highlights > 0.005 && <>Blown highlights {(clipped.highlights * 100).toFixed(1)}%.</>}
        </p>
      )}
    </div>
  );
}
