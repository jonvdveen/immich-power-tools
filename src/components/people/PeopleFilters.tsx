import { useRouter } from "next/router";
import { useMemo, useRef } from "react";
import {
  ArrowLeft, ArrowRight, Check, Loader2, MoreHorizontal, ScanFace, Trash2, X,
} from "lucide-react";

import { usePeopleFilterContext } from "@/contexts/PeopleFilterContext";
import { useCurrentUser } from "@/contexts/CurrentUserContext";
import { IPeopleFilter, IPersonListFilters } from "@/handlers/api/people.handler";
import { AlertDialog, IAlertDialogActions } from "../ui/alert-dialog";
import { Button } from "../ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { cn } from "@/lib/utils";

/**
 * The people grid's header.
 *
 * Merged from two toolbars. Face Review's filter and search and Manage
 * People's pager are on the bar, because they are what you touch while
 * working; sort, the face-count cap and the two whole-library actions are
 * behind the ⋯ menu, because they are what you touch once. Nine controls in a
 * row was the alternative.
 */

export const PEOPLE_FILTERS: { value: IPeopleFilter; label: string; hint: string }[] = [
  { value: "all", label: "All people", hint: "Everyone except hidden people" },
  { value: "named", label: "Named", hint: "People with a real name — excludes Stranger/Rando split-offs" },
  { value: "unnamed", label: "Unnamed", hint: "People Immich found but nobody has named yet" },
  { value: "hidden", label: "Hidden", hint: "People you have hidden. Nothing else lists them." },
  { value: "strangers", label: "Strangers (split-offs)", hint: "Faces split off a person and parked under a placeholder name" },
  { value: "prebirth", label: "Pre-birth faces", hint: "Faces dated before the person's birthday — almost always a wrong assignment" },
];

const SORTS: { sort: IPersonListFilters["sort"]; sortOrder: "asc" | "desc"; label: string }[] = [
  { sort: "faceCount", sortOrder: "desc", label: "Most faces first" },
  { sort: "faceCount", sortOrder: "asc", label: "Fewest faces first" },
  // No "most photos first": the card shows faces only, so that would order the
  // grid by a number nobody can see — and on this library it is within a
  // fraction of a percent of the face count anyway.
  { sort: "name", sortOrder: "asc", label: "Name A–Z" },
  { sort: "updatedAt", sortOrder: "desc", label: "Recently updated" },
];

interface IProps {
  /** People matching the current filter, across every page. */
  total: number;
  perPage: number;
  busy: null | "scan" | "clear";
  onScan: () => void;
  onClearEmpty: () => void;
}

export function PeopleFilters({ total, perPage, busy, onScan, onClearEmpty }: IProps) {
  const router = useRouter();
  const { isAdmin } = useCurrentUser() ?? {};
  const filters = usePeopleFilterContext();
  const {
    updateContext, page, query = "",
    filter = "all", sort = "faceCount", sortOrder = "desc",
    countOp = "lt", count = "",
  } = filters;

  const scanDialog = useRef<IAlertDialogActions>(null);
  const clearDialog = useRef<IAlertDialogActions>(null);

  const handleChange = (data: Partial<IPersonListFilters>) => {
    // Any filter change other than an explicit page navigation must reset
    // pagination: without this, typing a name while on page 2 keeps page=2
    // and the now-smaller result set returns nothing until the user clicks
    // back to page 1 manually.
    const nextData = "page" in data ? data : { ...data, page: 1 };
    updateContext(nextData);
    router.push(
      {
        pathname: router.pathname,
        query: {
          ...router.query,
          ...nextData,
          page: nextData.page && nextData.page !== 1 ? nextData.page : undefined,
          filter: nextData.filter || undefined,
          query: nextData.query || undefined,
          countOp: nextData.count ? nextData.countOp : undefined,
          count: nextData.count || undefined,
          sort: nextData.sort || undefined,
          sortOrder: nextData.sortOrder || undefined,
          // Superseded by `filter`; cleared so a stale URL can't re-apply them.
          type: undefined,
          visibility: undefined,
        },
      },
      undefined,
      { shallow: true }
    );
  };

  const pageNum = Math.max(1, parseInt(page?.toString() || "1", 10));
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const activeSort = useMemo(
    () => SORTS.find((s) => s.sort === sort && s.sortOrder === sortOrder),
    [sort, sortOrder]
  );

  /** Radix closes the menu on select and moves focus as it goes; opening the
   *  dialog on the next tick keeps it from being torn down mid-animation. */
  const openLater = (ref: React.RefObject<IAlertDialogActions | null>) =>
    setTimeout(() => ref.current?.open(), 0);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative">
        <Input
          type="text"
          placeholder="Search by name…"
          className="h-9 w-52 pr-7"
          defaultValue={query}
          onChange={(e) => handleChange({ query: e.target.value })}
        />
        {query && (
          <button
            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            aria-label="Clear search"
            onClick={() => handleChange({ query: "" })}
          >
            <X size={14} />
          </button>
        )}
      </div>

      <Select
        value={filter}
        onValueChange={(value) => handleChange({ filter: value as IPeopleFilter })}
      >
        <SelectTrigger className="h-9 w-48"><SelectValue /></SelectTrigger>
        <SelectContent>
          {PEOPLE_FILTERS.map((f) => (
            <SelectItem key={f.value} value={f.value} title={f.hint}>{f.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <div className="flex items-center gap-1">
        <Button
          size="sm"
          variant="outline"
          className="h-9 w-9 p-0"
          disabled={pageNum <= 1}
          onClick={() => handleChange({ page: pageNum - 1 })}
          title="Previous page"
        >
          <ArrowLeft size={16} />
        </Button>
        <span className="min-w-[5.5rem] text-center text-xs tabular-nums text-muted-foreground">
          {total > 0 ? `Page ${pageNum} of ${totalPages}` : "No people"}
        </span>
        <Button
          size="sm"
          variant="outline"
          className="h-9 w-9 p-0"
          disabled={pageNum >= totalPages}
          onClick={() => handleChange({ page: pageNum + 1 })}
          title="Next page"
        >
          <ArrowRight size={16} />
        </Button>
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" className="h-9 w-9 p-0" title="Sort, limits and library actions">
            {busy ? <Loader2 size={16} className="animate-spin" /> : <MoreHorizontal size={16} />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Sort</DropdownMenuLabel>
          {SORTS.map((s) => (
            <DropdownMenuItem
              key={`${s.sort}-${s.sortOrder}`}
              className="gap-2"
              onClick={() => handleChange({ sort: s.sort, sortOrder: s.sortOrder })}
            >
              <Check className={`h-3.5 w-3.5 ${s === activeSort ? "opacity-100" : "opacity-0"}`} />
              {s.label}
            </DropdownMenuItem>
          ))}

          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
            Only people with
          </DropdownMenuLabel>
          {/* Not menu items: this has to keep focus while you type, so the
              keyboard events stay inside it rather than driving the menu's
              type-ahead. The direction is two plain buttons rather than a
              Select for the same reason — a nested popover inside an open
              menu is a focus fight nobody wins. */}
          <div className="flex flex-col gap-1.5 px-2 pb-1.5" onKeyDown={(e) => e.stopPropagation()}>
            <div className="flex overflow-hidden rounded-md border">
              {([["gt", "More than"], ["lt", "Fewer than"]] as const).map(([op, label]) => (
                <button
                  key={op}
                  type="button"
                  className={cn(
                    "flex-1 px-2 py-1 text-xs transition-colors",
                    countOp === op
                      ? "bg-blue-600 text-white"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground"
                  )}
                  onClick={() => handleChange({ countOp: op, count })}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                min={0}
                placeholder="any"
                className="h-8 w-20"
                defaultValue={count}
                onChange={(e) => handleChange({ countOp, count: e.target.value })}
              />
              <span className="text-xs text-muted-foreground">faces</span>
              {count !== "" && (
                <button
                  className="ml-auto text-muted-foreground hover:text-foreground"
                  aria-label="Clear face-count filter"
                  onClick={() => handleChange({ countOp, count: "" })}
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          <DropdownMenuSeparator />
          {/* Immich gates PUT /jobs/facialRecognition on admin: true, so a
              non-admin's click would only ever 403. */}
          {isAdmin && (
            <DropdownMenuItem
              className="gap-2"
              disabled={!!busy}
              onSelect={() => openLater(scanDialog)}
            >
              <ScanFace className="h-3.5 w-3.5" />
              Scan unassigned faces
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            className="gap-2"
            disabled={!!busy}
            onSelect={() => openLater(clearDialog)}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete empty people
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* Both dialogs live outside the menu: Radix unmounts the menu on select,
          and a dialog rendered inside it would go with it. */}
      <AlertDialog
        ref={scanDialog}
        asChild
        title="Run facial recognition on missing faces?"
        description={'Queues Immich\'s Facial Recognition job in "Missing" mode: detected faces that aren\'t assigned to anyone yet get matched to your existing people. It never re-clusters existing assignments, so your manual corrections are safe. (The dangerous variant is "All", which this tool never uses.) When it finishes, you\'ll see how many faces were newly assigned and to whom.'}
        onConfirm={onScan}
      >
        <span className="hidden" />
      </AlertDialog>
      <AlertDialog
        ref={clearDialog}
        asChild
        title="Delete empty person records?"
        description="Removes YOUR person records that have zero visible faces — leftovers from failed or retried reassignments. People with any face at all are untouched, and other users' records are never affected."
        onConfirm={onClearEmpty}
      >
        <span className="hidden" />
      </AlertDialog>
    </div>
  );
}
