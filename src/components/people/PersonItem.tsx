import { IPerson } from "@/types/person";
import React, { useRef, useState } from "react";
import { mergePerson, searchPeople, updatePerson } from "@/handlers/api/people.handler";
import { PersonMergeDropdown } from "./PersonMergeDropdown";
import PersonBirthdayCell from "./PersonBirthdayCell";
import clsx from "clsx";
import Link from "next/link";
import { ArrowUpRight, Eye, EyeOff, GitMerge, Info, MoreHorizontal, ScanFace, Share2 } from "lucide-react";
import { useConfig } from "@/contexts/ConfigContext";
import { useToast } from "../ui/use-toast";
import ShareAssetsTrigger from "../shared/ShareAssetsTrigger";
import { Autocomplete, AutocompleteOption } from "../ui/autocomplete";
import { AlertDialog, IAlertDialogActions } from "../ui/alert-dialog";
import { Tooltip } from "../ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

interface IProps {
  person: IPerson;
  onRemove: (person: IPerson) => void;
  /** The grid filter in force, carried into review so "back" and a whole-person
   *  merge return to the list the user was actually working, not the default. */
  returnFilter?: string;
  /** Colour the "Unknown" placeholder so unnamed people stand out. Only true in
   *  the mixed views — in the Unnamed view every card is unnamed, and colouring
   *  all of them says nothing. */
  highlightUnnamed?: boolean;
}

export default function PersonItem({ person, onRemove, returnFilter, highlightUnnamed }: IProps) {
  const { exImmichUrl } = useConfig();
  const { toast } = useToast();
  const [editMode, setEditMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [formData, setFormData] = useState(person);
  const selectedPerson = useRef<AutocompleteOption | null>(null);
  const mergeDialogRef = useRef<IAlertDialogActions>(null);

  const reviewHref = returnFilter
    ? `/face-review/${person.id}?returnFilter=${encodeURIComponent(returnFilter)}`
    : `/face-review/${person.id}`;
  // faceCount only comes back on the merged grid's query; fall back to the
  // asset count so the card still says something on the legacy path.
  const faces = person.faceCount ?? person.assetCount;

  const handleEdit = () => {
    if (formData.name && formData.name !== person.name) {
      setLoading(true);
      return updatePerson(person.id, { name: formData.name })
        .then(() => {
          setEditMode(false);
          toast({ title: "Success", description: "Person updated successfully" });
        })
        .catch(() => {
          toast({ title: "Error", description: "Failed to update person", variant: "destructive" });
        })
        .finally(() => setLoading(false));
    } else {
      setEditMode(!editMode);
    }
  };

  const handleHide = (hidden: boolean) => {
    setLoading(true);
    return updatePerson(person.id, { isHidden: hidden })
      .then(() => setFormData((p) => ({ ...p, isHidden: hidden })))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  const handleMerge = async (option: AutocompleteOption) => {
    await mergePerson(person.id, [option.value]);
  };

  return (
    <div
      className={clsx(
        "group relative flex flex-col rounded-xl overflow-hidden border bg-card transition-all duration-200",
        "hover:shadow-lg hover:border-border/80",
        {
          "opacity-40": formData.isHidden,
          "border-border shadow-sm": formData.name,
          "border-border/40": !formData.name,
        }
      )}
    >
      {/* Image area. The photo itself is the way into review — the single most
          common thing to do with a person here. Everything else on the card
          (rename, birthday, hide, merge) sits outside the link so it still
          works with one click. */}
      <div className="relative aspect-square w-full overflow-hidden bg-muted">
        <Link href={reviewHref} className="block h-full w-full" title={`Review ${formData.name || "this person"}'s faces`}>
          {person.thumbnailPath ? (
            <img
              src={person.thumbnailPath}
              alt={formData.name || "Unknown"}
              className="w-full h-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-muted">
              <span className="text-4xl text-muted-foreground/30 font-light select-none">?</span>
            </div>
          )}
        </Link>

        {/* Gradient overlay — always visible at bottom */}
        <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/70 to-transparent pointer-events-none" />

        {/* Face count — bottom-left of image. The number that says how much
            review work is here, and what the list sorts by. */}
        <div className="absolute bottom-1.5 left-2 pointer-events-none">
          <span className="text-[10px] font-medium text-white/80 tabular-nums">
            {formData.isHidden && <span className="mr-0.5 opacity-70">Hidden ·</span>}
            {faces.toLocaleString()} face{faces === 1 ? "" : "s"}
          </span>
        </div>

        {/* Three-dot menu — top-right, visible on hover */}
        <div className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity duration-150">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="p-1 rounded-full bg-black/50 hover:bg-black/70 text-white backdrop-blur-sm transition-colors">
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={4} className="min-w-[160px]">
              <DropdownMenuItem asChild>
                <Link href={reviewHref} className="gap-2">
                  <ScanFace className="h-3.5 w-3.5" />
                  Review faces
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={`/people/${person.id}`} className="gap-2">
                  <Info className="h-3.5 w-3.5" />
                  View details
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href={`${exImmichUrl}/people/${person.id}`} target="_blank" className="gap-2">
                  <ArrowUpRight className="h-3.5 w-3.5" />
                  Open in Immich
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <ShareAssetsTrigger
                filters={{ personIds: [person.id] }}
                asDropdownItem
              >
                <Share2 className="h-3.5 w-3.5" />
                Share assets
              </ShareAssetsTrigger>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Quick actions — bottom-right, visible on hover */}
        <div className="absolute bottom-1.5 right-1.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity duration-150">
          <Tooltip content={formData.isHidden ? "Show person" : "Hide person"}>
            <button
              onClick={() => handleHide(!formData.isHidden)}
              disabled={loading}
              className="h-6 w-6 rounded-full bg-black/50 hover:bg-black/70 text-white backdrop-blur-sm flex items-center justify-center transition-colors"
            >
              {formData.isHidden ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            </button>
          </Tooltip>
          <Tooltip content="Merge">
            <span>
              <PersonMergeDropdown
                person={person}
                onRemove={onRemove}
                triggerClassName="!p-0 !h-6 !w-6 rounded-full !bg-black/50 hover:!bg-black/70 !text-white !border-transparent backdrop-blur-sm flex items-center justify-center"
                triggerIcon={<GitMerge className="h-3 w-3" />}
              />
            </span>
          </Tooltip>
        </div>
      </div>

      {/* Name + birthday section */}
      <div className="px-1.5 py-1.5 flex flex-col gap-1 min-w-0">
        {!editMode ? (
          <button
            className="text-left w-full text-xs font-semibold leading-snug hover:text-muted-foreground transition-colors truncate"
            onClick={() => setEditMode(true)}
            title={formData.name || "Click to set name"}
          >
            {formData.name || (
              <span
                className={clsx(
                  "font-normal italic text-[11px]",
                  highlightUnnamed
                    ? "text-red-400 dark:text-red-400/90"
                    : "text-muted-foreground/50"
                )}
              >
                Unknown
              </span>
            )}
          </button>
        ) : (
          <Autocomplete
            loadOptions={(query: string) =>
              searchPeople(query).then((people) =>
                people.map((p: any) => ({ label: p.name, value: p.id, imageUrl: p.thumbnailPath }))
              )
            }
            type="text"
            className="text-xs font-semibold w-full px-1 py-0.5 rounded-md"
            defaultValue={formData.name}
            placeholder="Enter name"
            autoFocus
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            value={formData.name}
            onOptionSelect={(value) => {
              mergeDialogRef.current?.open();
              selectedPerson.current = value;
            }}
            createNewLabel="Save"
            disabled={loading}
            onCreateNew={() => handleEdit()}
          />
        )}

        <PersonBirthdayCell person={person} />
      </div>

      <AlertDialog
        ref={mergeDialogRef}
        title="Merge Person"
        description="Are you sure you want to merge this person with the selected person?"
        onConfirm={() => {
          if (selectedPerson.current) handleMerge(selectedPerson.current);
        }}
      />
    </div>
  );
}
