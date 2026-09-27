import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { Info, Loader2, Search, X } from "lucide-react";

import LibraryTimeline from "@/components/image-info/LibraryTimeline";
import PageLayout from "@/components/layouts/PageLayout";
import Header from "@/components/shared/Header";
import { Input } from "@/components/ui/input";
import { ASSET_THUMBNAIL_PATH } from "@/config/routes";
import API from "@/lib/api";

/**
 * Image Info's front door: pick a photo to inspect.
 *
 * Empty search shows the whole library as a month-by-month timeline with a
 * date scrubber, driven by Immich's own /timeline/buckets API. Typing switches
 * to a flat filename search, and pasting an asset id jumps straight to it.
 */
export default function ImageInfoIndexPage() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [assets, setAssets] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchAssets = useCallback((query: string) => {
    setLoading(true);
    API.get("/api/assets/lookup", query ? { q: query } : {})
      .then((res: any) => {
        // A pasted id resolves to exactly one asset — go straight there rather
        // than making the user click the single result.
        if (res.exact && res.assets?.[0]) {
          router.push(`/assets/image-info/${res.assets[0].id}`);
          return;
        }
        setAssets(res.assets ?? []);
      })
      .catch(() => setAssets([]))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const searching = q.trim().length > 0;

  useEffect(() => {
    if (!searching) { setAssets([]); setLoading(false); return; }
    const t = setTimeout(() => fetchAssets(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q, searching, fetchAssets]);

  return (
    <PageLayout title="Image Info">
      <Header
        leftComponent="Image Info"
        rightComponent={
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Filename, or paste an asset ID…"
              className="h-9 w-72 pl-8 pr-7"
            />
            {q && (
              <button
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label="Clear"
                onClick={() => setQ("")}
              >
                <X size={14} />
              </button>
            )}
          </div>
        }
      />

      <div className="p-4">
        <p className="mb-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Info size={14} />
          Everything the database knows about one photo — capture settings, faces, text read off
          the image, what it looks like, and Immich&apos;s own bookkeeping.
        </p>

        {!searching ? (
          <LibraryTimeline />
        ) : loading ? (
          <div className="grid h-40 place-items-center"><Loader2 className="animate-spin text-muted-foreground" /></div>
        ) : !assets.length ? (
          <p className="py-16 text-center text-sm text-muted-foreground">Nothing matching &ldquo;{q}&rdquo;.</p>
        ) : (
          <>
            <div className="mb-2 text-xs text-muted-foreground">
              {assets.length} match{assets.length === 1 ? "" : "es"}
              {assets.length >= 48 && " (first 48 — narrow the search for more)"}
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-3">
              {assets.map((a) => (
                <Link key={a.id} href={`/assets/image-info/${a.id}`} className="group">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={ASSET_THUMBNAIL_PATH(a.id)}
                    alt={a.originalFileName}
                    className="aspect-square w-full rounded-lg border object-cover transition-colors group-hover:border-primary"
                  />
                  <div className="mt-1 truncate text-[11px] text-muted-foreground" title={a.originalFileName}>
                    {a.originalFileName}
                  </div>
                </Link>
              ))}
            </div>
          </>
        )}
      </div>
    </PageLayout>
  );
}
