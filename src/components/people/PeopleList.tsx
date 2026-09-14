import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { CheckCircle2, Loader2, Users, X } from "lucide-react";
import toast from "react-hot-toast";

import PageLayout from "../layouts/PageLayout";
import Header from "../shared/Header";
import Loader from "../ui/loader";
import PersonItem from "./PersonItem";
import { PEOPLE_FILTERS, PeopleFilters } from "./PeopleFilters";
import PeopleFilterContext from "@/contexts/PeopleFilterContext";
import {
  IPeopleFilter, IPersonListFilters, listPeople,
} from "@/handlers/api/people.handler";
import {
  clearEmptyPeople, getScanStatus, listFaceReviewPeople, scanMissing,
} from "@/handlers/api/faceReview.handler";
import { IFaceReviewPerson } from "@/types/faceReview";
import { IPerson } from "@/types/person";

const COLS_KEY = "people_grid_cols";
const PER_PAGE = 60;

function getStoredCols(): number {
  if (typeof window === "undefined") return 6;
  const v = parseInt(localStorage.getItem(COLS_KEY) || "", 10);
  return isNaN(v) ? 6 : Math.min(20, Math.max(3, v));
}

const FILTER_VALUES = PEOPLE_FILTERS.map((f) => f.value);
const isFilter = (v: unknown): v is IPeopleFilter =>
  typeof v === "string" && (FILTER_VALUES as string[]).includes(v);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Faces still queued/processing in the facial-recognition job. */
const remainingFrom = (jc: Record<string, number> = {}) =>
  (jc.active || 0) + (jc.waiting || 0) + (jc.delayed || 0) + (jc.paused || 0);

type IScan =
  | { phase: "idle" }
  | { phase: "running"; remaining: number }
  | { phase: "done"; total: number; gainers: { name: string; delta: number }[] };

/**
 * Manage People — the merged grid.
 *
 * Was two pages. This one keeps Manage People's cards (big thumbnail, inline
 * rename, birthday, merge, hide) and takes Face Review's filters, face counts
 * and library actions; clicking a face opens the Face Review workspace for
 * that person. `/face-review` now redirects here.
 *
 * The filter defaults to "all" rather than Face Review's "named": a page
 * called Manage People that opens showing none of your unnamed people is
 * surprising, and naming them is the commonest reason to be here.
 */
export default function PeopleList() {
  const router = useRouter();
  const [people, setPeople] = useState<IPerson[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [cols, setCols] = useState<number>(6);
  const [busy, setBusy] = useState<null | "scan" | "clear">(null);
  const [scan, setScan] = useState<IScan>({ phase: "idle" });
  const cancelledRef = useRef(false);
  useEffect(() => () => { cancelledRef.current = true; }, []);

  const [filters, setFilters] = useState<IPersonListFilters>({
    filter: "all",
    sort: "faceCount",
    sortOrder: "desc",
    ...router.query,
    // A ?filter= that isn't one of ours would 400 the endpoint; fall back
    // rather than trusting whatever is in the URL bar.
    ...(isFilter(router.query.filter) ? { filter: router.query.filter } : {}),
    page: Number(router.query.page) || 1,
    perPage: PER_PAGE,
  });

  useEffect(() => {
    setCols(getStoredCols());
  }, []);

  /**
   * `/` is statically optimised, so on a cold load `router.query` is empty for
   * the first render and only fills in once the router is ready. Without this
   * the useState initialiser above sees nothing and a URL like
   * `/?filter=unnamed` — which is exactly what /face-review now redirects to —
   * would silently land on the default view.
   */
  const hydrated = useRef(false);
  useEffect(() => {
    if (!router.isReady || hydrated.current) return;
    hydrated.current = true;
    const q = router.query;
    if (!q.filter && !q.page && !q.query && !q.sort && !q.sortOrder && !q.count) return;
    setFilters((prev) => ({
      ...prev,
      ...q,
      ...(isFilter(q.filter) ? { filter: q.filter } : {}),
      page: Number(q.page) || 1,
      perPage: PER_PAGE,
    }));
  }, [router.isReady, router.query]);

  const handleColsChange = (val: number) => {
    setCols(val);
    localStorage.setItem(COLS_KEY, String(val));
  };

  const fetchData = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    return listPeople(filters)
      .then((response) => {
        setPeople(response.people);
        setTotal(response.total);
      })
      .catch((error) => setErrorMessage(error.message))
      .finally(() => setLoading(false));
  }, [filters]);

  const handleRemove = (person: IPerson) => {
    setPeople((prev) => prev.filter((p) => p.id !== person.id));
  };

  useEffect(() => {
    if (!router.isReady) return;
    fetchData();
  }, [router.isReady, fetchData]);

  /**
   * Snapshot this owner's face counts, queue the (instance-wide) Missing
   * recognition job, poll the queue until it drains, then diff the counts to
   * show exactly which people gained faces. The job can take a while on a big
   * library, so the banner is non-blocking — the grid stays usable.
   */
  const runScan = async () => {
    setBusy("scan");
    setScan({ phase: "running", remaining: 0 });
    try {
      const before = await listFaceReviewPeople("all");
      const beforeById = new Map<string, number>(
        (before.people ?? []).map((p: IFaceReviewPerson) => [p.id, p.faceCount])
      );

      await scanMissing();

      // Poll until the queue is idle. Break as soon as a job we saw running
      // drains; if the job never showed work (nothing to process), give it a
      // short grace window instead of waiting forever. Hard cap at 20 min.
      let sawActivity = false;
      let idlePolls = 0;
      const startedAt = Date.now();
      const MAX_MS = 20 * 60 * 1000;
      while (!cancelledRef.current) {
        await sleep(2500);
        if (cancelledRef.current) return;
        let remaining = 0;
        try {
          const status = await getScanStatus();
          remaining = remainingFrom(status.jobCounts);
        } catch {
          // transient — treat as idle-ish, keep polling within the cap
        }
        setScan((s) => (s.phase === "running" ? { phase: "running", remaining } : s));
        if (remaining > 0) { sawActivity = true; idlePolls = 0; }
        else idlePolls += 1;
        const done = (sawActivity && remaining === 0) || (!sawActivity && idlePolls >= 4);
        if (done || Date.now() - startedAt > MAX_MS) break;
      }
      if (cancelledRef.current) return;

      const after = await listFaceReviewPeople("all");
      const gainers = (after.people ?? [])
        .map((p: IFaceReviewPerson) => ({ name: p.name || "(unnamed)", delta: p.faceCount - (beforeById.get(p.id) ?? 0) }))
        .filter((g: { delta: number }) => g.delta > 0)
        .sort((a: { delta: number }, b: { delta: number }) => b.delta - a.delta);
      const totalGained = gainers.reduce((sum: number, g: { delta: number }) => sum + g.delta, 0);

      setScan({ phase: "done", total: totalGained, gainers });
      fetchData();
    } catch (e: any) {
      setScan({ phase: "idle" });
      toast.error(`Scan failed: ${e?.error || e?.message || "unknown"}`);
    } finally {
      setBusy(null);
    }
  };

  const runClearEmpty = async () => {
    setBusy("clear");
    try {
      const res = await clearEmptyPeople();
      toast.success(`Deleted ${res.deleted} empty ${res.deleted === 1 ? "person" : "people"}`);
      fetchData();
    } catch (e: any) {
      toast.error(`Failed: ${e?.error || e?.message || "unknown"}`);
    } finally {
      setBusy(null);
    }
  };

  const activeFilter = PEOPLE_FILTERS.find((f) => f.value === filters.filter);

  const renderContent = () => {
    if (loading) return <Loader />;
    if (errorMessage) return <div className="p-4 text-sm text-destructive">{errorMessage}</div>;
    if (!people.length) return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-muted-foreground">
        <Users className="h-10 w-10 opacity-30" />
        <p className="text-sm">
          {filters.query
            ? `No people match “${filters.query}”`
            : `No people in ${activeFilter?.label ?? "this view"}`}
        </p>
      </div>
    );

    return (
      <div
        className="grid gap-2 p-3"
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {people.map((person) => (
          <PersonItem
            person={person}
            key={person.id}
            onRemove={handleRemove}
            returnFilter={filters.filter}
            highlightUnnamed={filters.filter === "all"}
          />
        ))}
      </div>
    );
  };

  return (
    <PeopleFilterContext.Provider
      value={{
        ...filters,
        updateContext: (newConfig) => setFilters((prev) => ({ ...prev, ...newConfig })),
      }}
    >
      <PageLayout className="!p-0 !mb-0 relative" title="Manage People">
        <Header
          leftComponent="Manage People"
          rightComponent={
            <PeopleFilters
              total={total}
              perPage={PER_PAGE}
              busy={busy}
              onScan={runScan}
              onClearEmpty={runClearEmpty}
            />
          }
        />

        {scan.phase !== "idle" && (
          <div className="mx-3 mt-3 flex items-start gap-3 rounded-lg border border-primary bg-card px-4 py-3 text-sm">
            {scan.phase === "running" ? (
              <>
                <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-primary" />
                <div>
                  <div className="font-medium">Recognising unassigned faces…</div>
                  <div className="text-muted-foreground">
                    {scan.remaining > 0
                      ? `${scan.remaining.toLocaleString()} face${scan.remaining === 1 ? "" : "s"} left in the queue.`
                      : "Waiting for the job to settle."}{" "}
                    You can keep working while this runs.
                  </div>
                </div>
              </>
            ) : (
              <>
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <div className="min-w-0 flex-1">
                  {scan.total > 0 ? (
                    <>
                      <div className="font-medium">
                        {scan.total.toLocaleString()} face{scan.total === 1 ? "" : "s"} newly assigned across{" "}
                        {scan.gainers.length} {scan.gainers.length === 1 ? "person" : "people"}.
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-muted-foreground">
                        {scan.gainers.map((g) => (
                          <span key={g.name}>{g.name} <span className="text-emerald-600">+{g.delta}</span></span>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="font-medium">
                      No new faces were assigned to your people. Anything still unrecognised has no confident match yet.
                    </div>
                  )}
                </div>
                <button
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                  aria-label="Dismiss"
                  onClick={() => setScan({ phase: "idle" })}
                >
                  <X size={16} />
                </button>
              </>
            )}
          </div>
        )}

        {renderContent()}

        {/* Grid size slider — fixed bottom-left */}
        <div className="fixed bottom-4 left-[210px] z-20 flex items-center gap-3 rounded-full border bg-background/90 px-4 py-2 shadow-md backdrop-blur-sm lg:left-[250px]">
          <Users className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            type="range"
            min={3}
            max={20}
            step={1}
            value={cols}
            onChange={(e) => handleColsChange(Number(e.target.value))}
            className="h-1.5 w-28 cursor-pointer appearance-none rounded-full bg-muted accent-foreground"
            title={`${cols} per row`}
          />
          <span className="w-4 text-center font-mono text-xs text-muted-foreground">{cols}</span>
          {total > 0 && (
            <span className="border-l pl-3 text-xs tabular-nums text-muted-foreground">
              {total.toLocaleString()} {total === 1 ? "person" : "people"}
            </span>
          )}
        </div>
      </PageLayout>
    </PeopleFilterContext.Provider>
  );
}
