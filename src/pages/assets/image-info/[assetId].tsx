import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import {
  Aperture, ArrowUpRight, Camera, Copy, Database, FileStack, Images, Info, Layers,
  MapPin, ScanText, Sparkles, Tags as TagsIcon, Timer, UserSquare, Wrench,
} from "lucide-react";

import Histogram from "@/components/image-info/Histogram";
import ImageCanvas, { CopyValue, IFaceBox, IOcrBox } from "@/components/image-info/ImageCanvas";
import PageLayout from "@/components/layouts/PageLayout";
import Header from "@/components/shared/Header";
import Loader from "@/components/ui/loader";
import { ASSET_PREVIEW_PATH, ASSET_THUMBNAIL_PATH, PERSON_THUBNAIL_PATH } from "@/config/routes";
import { useConfig } from "@/contexts/ConfigContext";
import { humanizeBytes } from "@/helpers/string.helper";
import API from "@/lib/api";
import { ASPECT_SHAPES, nearestNamedRatio, shapeOf } from "@/lib/workflow/aspectRatio";

/**
 * Image Info — everything the database knows about one photo, on one page.
 *
 * Laid out the way a photo application's metadata panel is: the picture stays
 * put on the left while the facts scroll on the right, because the point of
 * the page is to read a number and look back at the image.
 *
 * Values are shown as they are stored, not prettified into vagueness — a path
 * is the real path, a checksum is the real checksum, and anything worth
 * pasting elsewhere is click-to-copy.
 */

const fmt = {
  date(v: string | null | undefined, withZone = true) {
    if (!v) return null;
    const d = new Date(v);
    if (isNaN(d.getTime())) return String(v);
    return d.toLocaleString(undefined, {
      year: "numeric", month: "short", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
      ...(withZone ? { timeZoneName: "short" as const } : {}),
    });
  },
  /** Shutter speed the way a camera prints it. */
  shutter(v: string | number | null | undefined) {
    if (v == null || v === "") return null;
    const n = typeof v === "number" ? v : parseFloat(String(v));
    if (!Number.isFinite(n)) return String(v);
    if (n >= 1) return `${n % 1 === 0 ? n : n.toFixed(1)}s`;
    return `1/${Math.round(1 / n)}s`;
  },
  num(v: unknown, digits = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: digits }) : null;
  },
};

function Section({ id, icon: Icon, title, count, action, children }: {
  id: string;
  icon: React.ElementType;
  title: string;
  count?: number | null;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    // The scrollport is <main>, which already starts below the page header, so
    // the only thing an anchor jump has to clear is the chip nav itself. Sized
    // for the two-line case it wraps to on a narrow column; the one-line case
    // just leaves a little air.
    <section id={id} className="scroll-mt-20">
      <h2 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <Icon size={13} />
        {title}
        {count != null && <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] tabular-nums">{count}</span>}
        {action && <span className="ml-auto">{action}</span>}
      </h2>
      <div className="rounded-lg border bg-card p-3">{children}</div>
    </section>
  );
}

/** One label/value line. Values are monospaced so columns of numbers line up. */
function Row({ label, children, mono = true }: { label: string; children: React.ReactNode; mono?: boolean }) {
  if (children === null || children === undefined || children === "") return null;
  return (
    <div className="flex items-baseline gap-3 border-b border-border/40 py-1 last:border-0">
      <span className="w-40 shrink-0 text-xs text-muted-foreground">{label}</span>
      {/* overflow-wrap:anywhere, NOT break-words. They look interchangeable and
          are not: `break-word` lets a long string wrap once a width is imposed
          but does not reduce the element's intrinsic min-content, so a 60-char
          filesystem path still forces the whole column wide. `anywhere` counts
          against min-content too, which is what keeps this page inside a narrow
          window. Measured: the facts column went from 1131px to 223px. */}
      <span className={`min-w-0 flex-1 [overflow-wrap:anywhere] text-xs ${mono ? "font-mono tabular-nums" : ""}`}>{children}</span>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-xs italic text-muted-foreground">{children}</p>;
}

const NAV = [
  { id: "capture", label: "Capture" },
  { id: "image", label: "Image" },
  { id: "location", label: "Location" },
  { id: "people", label: "People" },
  { id: "organisation", label: "Tags & Albums" },
  { id: "text", label: "Text" },
  { id: "similar", label: "Similar" },
  { id: "processing", label: "Processing" },
  { id: "immich", label: "Immich" },
  { id: "raw", label: "Raw EXIF" },
];

export default function ImageInfoPage() {
  const router = useRouter();
  const { assetId } = router.query as { assetId?: string };
  const { exImmichUrl } = useConfig();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Clamped rather than scrolled: a scroll box inside a scrolling page traps
  // the wheel and hides how much text there is.
  const [ocrExpanded, setOcrExpanded] = useState(false);
  /** Hovering a person in the list lights up their box on the picture. */
  const [activeFace, setActiveFace] = useState<string | null>(null);

  useEffect(() => {
    if (!assetId) return;
    setLoading(true);
    setError(null);
    API.get(`/api/assets/${assetId}/full-info`)
      .then(setData)
      .catch((e: any) => setError(e?.error || e?.message || "Could not load that asset"))
      .finally(() => setLoading(false));
  }, [assetId]);

  const a = data?.asset;
  const e = data?.exif;
  const d = data?.derived;

  const shape = useMemo(() => shapeOf(d?.width, d?.height), [d]);
  const shapeLabel = ASPECT_SHAPES.find((s) => s.value === shape)?.label ?? null;
  const namedRatio = useMemo(() => nearestNamedRatio(d?.width, d?.height), [d]);

  /** The EXIF pair disagreeing with the asset pair means the file is stored
   *  rotated. It explains a lot of surprising results, so it is called out. */
  const storedRotated = !!(
    d?.sensorWidth && d?.sensorHeight && d?.width && d?.height &&
    (d.sensorWidth > d.sensorHeight) !== (d.width > d.height)
  );

  if (!assetId || loading) {
    return <PageLayout title="Image Info"><div className="grid h-64 place-items-center"><Loader /></div></PageLayout>;
  }
  if (error) {
    return (
      <PageLayout title="Image Info">
        <Header leftComponent="Image Info" />
        <div className="p-8 text-center">
          <p className="text-sm text-destructive">{error}</p>
          <Link href="/assets/image-info" className="mt-3 inline-block text-xs underline">Pick another photo</Link>
        </div>
      </PageLayout>
    );
  }

  const exposure = [
    e?.fNumber ? `ƒ/${Number(e.fNumber).toFixed(1).replace(/\.0$/, "")}` : null,
    fmt.shutter(e?.exposureTime),
    e?.iso ? `ISO ${fmt.num(e.iso)}` : null,
    e?.focalLength ? `${fmt.num(e.focalLength, 1)}mm` : null,
  ].filter(Boolean);

  return (
    <PageLayout className="!p-0" title={`Info: ${a?.originalFileName ?? ""}`}>
      <Header
        leftComponent={
          <div className="flex min-w-0 items-center gap-2">
            <Info size={15} className="shrink-0 text-muted-foreground" />
            <span className="truncate font-medium">{a?.originalFileName}</span>
            {!a?.isMine && (
              <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-600 dark:text-amber-500">
                {a?.ownerName}&apos;s
              </span>
            )}
          </div>
        }
        rightComponent={
          <Link
            href={`${exImmichUrl}/photos/${a?.id}`}
            target="_blank"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs hover:bg-accent"
          >
            <ArrowUpRight size={13} /> Open in Immich
          </Link>
        }
      />

      <div className="grid gap-5 p-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* ─────────────── the picture, and what was read off it ─────────────── */}
        <div className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <ImageCanvas
            src={ASSET_PREVIEW_PATH(String(assetId))}
            alt={a?.originalFileName ?? "asset"}
            width={d?.width}
            height={d?.height}
            faces={(data.faces ?? []) as IFaceBox[]}
            ocrBoxes={(data.ocr?.boxes ?? []) as IOcrBox[]}
            activeFace={activeFace}
          />

          <Histogram src={ASSET_PREVIEW_PATH(String(assetId))} />

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { k: "Dimensions", v: d?.width && d?.height ? `${d.width} × ${d.height}` : "—" },
              { k: "Megapixels", v: d?.megapixels != null ? `${d.megapixels} MP` : "—" },
              { k: "File size", v: e?.fileSizeInByte ? humanizeBytes(Number(e.fileSizeInByte)) : "—" },
              { k: "Shape", v: shapeLabel ?? "—" },
            ].map((s) => (
              <div key={s.k} className="rounded-md border bg-card px-2.5 py-1.5">
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{s.k}</div>
                <div className="truncate font-mono text-xs tabular-nums">{s.v}</div>
              </div>
            ))}
          </div>

          {exposure.length > 0 && (
            <div className="rounded-md border bg-card px-3 py-2 text-center font-mono text-sm tracking-tight">
              {exposure.join("  ·  ")}
            </div>
          )}
        </div>

        {/* ─────────────────────────── the facts ─────────────────────────── */}
        <div className="space-y-5">
          <nav className="sticky top-0 z-10 -mx-1 mb-1 flex flex-wrap gap-1 border-b bg-background/95 px-1 pb-2 pt-1.5 backdrop-blur">
            {NAV.map((n) => (
              <a
                key={n.id}
                href={`#${n.id}`}
                className="rounded border px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {n.label}
              </a>
            ))}
          </nav>

          <Section id="capture" icon={Camera} title="Capture">
            {/* Aperture, shutter, ISO and focal length live in the readout under
                the picture and are deliberately not repeated here. */}
            <Row label="Camera">{[e?.make, e?.model].filter(Boolean).join(" ") || null}</Row>
            <Row label="Lens">{e?.lensModel}</Row>
            <Row label="Taken">{fmt.date(e?.dateTimeOriginal)}</Row>
            <Row label="Local time">{fmt.date(a?.localDateTime, false)}</Row>
            <Row label="Time zone">{e?.timeZone}</Row>
            <Row label="Frame rate">{e?.fps ? `${fmt.num(e.fps, 2)} fps` : null}</Row>
            <Row label="Duration">{a?.duration}</Row>
            {!e && <Empty>Immich has not extracted metadata for this asset.</Empty>}
          </Section>

          <Section id="image" icon={Aperture} title="Image">
            {/* Size, megapixels and shape are in the tiles under the picture. */}
            <Row label="Aspect ratio">
              {d?.ratio ? `${d.ratio} : 1${namedRatio ? `  (≈ ${namedRatio})` : ""}` : null}
            </Row>
            <Row label="Sensor size">
              {d?.sensorWidth && d?.sensorHeight ? `${d.sensorWidth} × ${d.sensorHeight} px` : null}
            </Row>
            <Row label="EXIF orientation">{d?.orientationRaw}</Row>
            {storedRotated && (
              <p className="mt-2 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-700 dark:text-amber-400">
                Stored rotated. The file holds this image {d.sensorWidth} × {d.sensorHeight} and an
                orientation flag; Immich turns it for display, which is why the two sizes disagree.
                Anything judging shape from the raw EXIF pair would get this photo backwards.
              </p>
            )}
            <Row label="Colour space">{e?.colorspace}</Row>
            <Row label="Colour profile">{e?.profileDescription}</Row>
            <Row label="Bits per sample">{e?.bitsPerSample}</Row>
            <Row label="Projection">{e?.projectionType}</Row>
            <Row label="Rating">{e?.rating != null ? `${e.rating} / 5` : null}</Row>
            <Row label="Description" mono={false}>{e?.description}</Row>
          </Section>

          <Section id="location" icon={MapPin} title="Location">
            {e?.latitude != null && e?.longitude != null ? (
              <>
                <Row label="Coordinates">
                  <CopyValue value={`${e.latitude}, ${e.longitude}`} />
                </Row>
                <Row label="Place" mono={false}>
                  {[e.city, e.state, e.country].filter(Boolean).join(", ") || null}
                </Row>
                <Row label="Map" mono={false}>
                  <a
                    className="inline-flex items-center gap-1 underline"
                    href={`https://www.openstreetmap.org/?mlat=${e.latitude}&mlon=${e.longitude}#map=15/${e.latitude}/${e.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    OpenStreetMap <ArrowUpRight size={11} />
                  </a>
                </Row>
              </>
            ) : (
              <Empty>No coordinates. {[e?.city, e?.country].filter(Boolean).join(", ") || "No place name either."}</Empty>
            )}
          </Section>

          <Section
            id="people"
            icon={UserSquare}
            title="People"
            count={data.faces?.length ?? 0}
            action={
              data.faces?.length ? (
                <a
                  href={`${exImmichUrl}/photos/${a?.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-normal normal-case tracking-normal text-muted-foreground hover:bg-accent hover:text-foreground"
                  title="Opens this photo in Immich, where a face can be reassigned to the right person or hidden. Power Tools does not edit face assignments from here."
                >
                  <Wrench size={11} /> Fix faces in Immich
                </a>
              ) : null
            }
          >
            {data.faces?.length ? (
              <div className="flex flex-wrap gap-2">
                {data.faces.map((f: IFaceBox & { personHidden?: boolean }, i: number) => (
                  <div
                    key={f.id}
                    className="flex items-center gap-2 rounded-md border px-2 py-1 transition-colors hover:border-primary"
                    onMouseEnter={() => setActiveFace(f.id)}
                    onMouseLeave={() => setActiveFace(null)}
                  >
                    <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full text-[9px] font-semibold tabular-nums text-white ${
                      f.personName ? "bg-green-600" : "bg-slate-500"
                    }`}>{i + 1}</span>
                    {f.personId ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={PERSON_THUBNAIL_PATH(f.personId)}
                        alt={f.personName ?? "unnamed"}
                        className="h-7 w-7 rounded-full bg-muted object-cover"
                      />
                    ) : (
                      <span className="grid h-7 w-7 place-items-center rounded-full bg-muted text-[10px] text-muted-foreground">?</span>
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-xs">
                        {f.personId
                          ? (f.personName
                              ? <Link href={`/face-review/${f.personId}`} className="hover:underline">{f.personName}</Link>
                              : <span className="italic text-muted-foreground">unnamed cluster</span>)
                          : <span className="italic text-muted-foreground">not assigned</span>}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {f.sourceType === "manual" ? "added by hand" : "detected"}
                        {!f.isVisible && " · hidden"}
                        {f.personHidden && " · person hidden"}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <Empty>No faces on this photo.</Empty>
            )}
          </Section>

          <Section id="organisation" icon={TagsIcon} title="Tags & Albums">
            <div className="space-y-2">
              <div>
                <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">Tags</div>
                {data.tags?.length ? (
                  <div className="flex flex-wrap gap-1">
                    {data.tags.map((t: any) => (
                      <span key={t.id} className="rounded border px-1.5 py-0.5 font-mono text-[11px]">{t.value}</span>
                    ))}
                  </div>
                ) : <Empty>Untagged.</Empty>}
              </div>
              <div>
                <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">Albums</div>
                {data.albums?.length ? (
                  <div className="flex flex-wrap gap-1">
                    {data.albums.map((al: any) => (
                      <Link
                        key={al.id}
                        href={`/albums/${al.id}`}
                        className="rounded border px-1.5 py-0.5 text-[11px] hover:bg-accent"
                      >
                        {al.name}
                        <span className="ml-1 tabular-nums text-muted-foreground">{al.assetCount}</span>
                      </Link>
                    ))}
                  </div>
                ) : <Empty>Not in any album.</Empty>}
              </div>
            </div>
          </Section>

          <Section id="text" icon={ScanText} title="Text found in the image" count={data.ocr?.boxes?.length ?? 0}>
            {data.ocr?.text ? (
              <>
                <p className={`whitespace-pre-wrap rounded bg-muted/40 p-2 text-xs leading-relaxed ${
                  ocrExpanded ? "" : "line-clamp-[12]"
                }`}>
                  {data.ocr.text}
                </p>
                {data.ocr.text.length > 700 && (
                  <button
                    className="mt-1 text-[11px] underline text-muted-foreground hover:text-foreground"
                    onClick={() => setOcrExpanded((v) => !v)}
                  >
                    {ocrExpanded ? "Show less" : `Show all ${data.ocr.text.length.toLocaleString()} characters`}
                  </button>
                )}
                {data.ocr.truncated && (
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    Only the first {data.ocr.boxes.length} boxes are drawn on the picture; the text above is complete.
                  </p>
                )}
              </>
            ) : (
              <Empty>Immich read no text in this image.</Empty>
            )}
          </Section>

          <Section id="similar" icon={Sparkles} title="Visually similar" count={data.similar?.length ?? 0}>
            {data.similar?.length ? (
              <>
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
                  {data.similar.map((s: any) => (
                    <Link key={s.id} href={`/assets/image-info/${s.id}`} title={`${s.originalFileName}\ndistance ${s.distance}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={ASSET_THUMBNAIL_PATH(s.id)}
                        alt={s.originalFileName}
                        className="aspect-square w-full rounded border object-cover transition-opacity hover:opacity-80"
                      />
                      <div className="mt-0.5 text-center font-mono text-[9px] tabular-nums text-muted-foreground">
                        {s.distance}
                      </div>
                    </Link>
                  ))}
                </div>
                <p className="mt-2 text-[10px] text-muted-foreground">
                  Nearest neighbours by Immich&apos;s own image fingerprint, within this library.
                  Lower is closer — below about 0.05 is usually the same photo.
                </p>
              </>
            ) : (
              <Empty>No fingerprint stored yet, so nothing to compare against.</Empty>
            )}
          </Section>

          <Section id="processing" icon={Timer} title="Processing">
            <Row label="Metadata extracted">{fmt.date(data.jobs?.metadataExtractedAt)}</Row>
            <Row label="Faces recognised">{fmt.date(data.jobs?.facesRecognizedAt)}</Row>
            <Row label="Duplicates checked">{fmt.date(data.jobs?.duplicatesDetectedAt)}</Row>
            <Row label="Text read (OCR)">{fmt.date(data.jobs?.ocrAt)}</Row>
            {!data.jobs && <Empty>No job status recorded — nothing has processed this asset yet.</Empty>}
          </Section>

          <Section id="immich" icon={Database} title="Immich internals">
            <Row label="Asset ID"><CopyValue value={a.id} /></Row>
            <Row label="Owner" mono={false}>{a.ownerName}{a.isMine ? " (you)" : ""}</Row>
            <Row label="Original path"><CopyValue value={a.originalPath} /></Row>
            <Row label="Checksum">
              <CopyValue value={`${a.checksum}${a.checksumAlgorithm ? ` (${a.checksumAlgorithm})` : ""}`} />
            </Row>
            <Row label="Type">{a.type}</Row>
            <Row label="Visibility">{a.visibility}</Row>
            <Row label="Status">{a.status}</Row>
            <Row label="Flags">
              {[
                a.isFavorite && "favourite",
                a.isOffline && "offline",
                a.isExternal && "external",
                a.isEdited && "edited",
                a.deletedAt && "trashed",
              ].filter(Boolean).join(", ") || "none"}
            </Row>
            <Row label="Library"><CopyValue value={a.libraryId ?? "—"} /></Row>
            <Row label="Added to Immich">{fmt.date(a.createdAt)}</Row>
            <Row label="File created">{fmt.date(a.fileCreatedAt)}</Row>
            <Row label="File modified">{fmt.date(a.fileModifiedAt)}</Row>
            <Row label="Record updated">{fmt.date(a.updatedAt)}</Row>

            {data.stack && (
              <Row label="Stack" mono={false}>
                <span className="inline-flex items-center gap-1.5">
                  <Layers size={12} />
                  {data.stack.count} asset{data.stack.count === 1 ? "" : "s"}
                  {data.stack.primaryAssetId === a.id
                    ? " — this one is the cover"
                    : <Link href={`/assets/image-info/${data.stack.primaryAssetId}`} className="underline">see the cover</Link>}
                </span>
              </Row>
            )}
            {data.duplicates?.length > 0 && (
              <Row label="Immich duplicates" mono={false}>
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  <FileStack size={12} />
                  {data.duplicates.map((dup: any) => (
                    <Link key={dup.id} href={`/assets/image-info/${dup.id}`} className="underline">
                      {dup.originalFileName}
                    </Link>
                  ))}
                </span>
              </Row>
            )}
            {a.livePhotoVideoId && (
              <Row label="Live photo video"><CopyValue value={a.livePhotoVideoId} /></Row>
            )}

            {data.files?.length > 0 && (
              <div className="mt-2">
                <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">Generated files</div>
                {data.files.map((f: any) => (
                  <Row key={f.path} label={f.type}><CopyValue value={f.path} /></Row>
                ))}
              </div>
            )}
            {data.metadata?.length > 0 && (
              <div className="mt-2">
                <div className="mb-1 text-[10px] uppercase tracking-wide text-muted-foreground">Extra metadata</div>
                {data.metadata.map((m: any) => (
                  <Row key={m.key} label={m.key}>{JSON.stringify(m.value)}</Row>
                ))}
              </div>
            )}
          </Section>

          <Section id="raw" icon={Images} title="Raw EXIF" count={Object.keys(data.exifAll ?? {}).length}>
            {Object.keys(data.exifAll ?? {}).length ? (
              <div>
                {Object.entries(data.exifAll)
                  .filter(([, v]) => v !== null && v !== "")
                  .map(([k, v]) => (
                    <Row key={k} label={k}>
                      {typeof v === "object" ? JSON.stringify(v) : String(v)}
                    </Row>
                  ))}
              </div>
            ) : <Empty>No EXIF row for this asset.</Empty>}
          </Section>

          <p className="pb-8 text-[10px] text-muted-foreground">
            <Copy size={10} className="mr-1 inline" />
            Values are shown exactly as Immich stores them. Click any monospaced id or path to copy it.
          </p>
        </div>
      </div>
    </PageLayout>
  );
}
