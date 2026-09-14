import { LIST_PEOPLE_PATH, MERGE_PERSON_PATH, SEARCH_PEOPLE_PATH, SIMILAR_FACES_PATH, UPDATE_PERSON_PATH } from "@/config/routes"
import { cleanUpPerson } from "@/helpers/person.helper";
import API from "@/lib/api"
import { IPeopleListResponse, IPerson } from "@/types/person"

type ISortField = "assetCount" | "faceCount" | "name" | "updatedAt" | "createdAt";

/** The merged people grid's filters. "all" excludes hidden people — hidden is
 *  its own choice, and a person hidden on purpose should stay that way. */
export type IPeopleFilter = "all" | "named" | "unnamed" | "strangers" | "hidden" | "prebirth";

export interface IPersonListFilters {
  page: number | string;
  perPage?: number;
  minimumAssetCount?: number;
  /** Upper bound on the count — faces on the ?filter= branch, assets on the legacy one. */
  maximumAssetCount?: number;
  sort?: ISortField;
  sortOrder?: "asc" | "desc";
  /** Present = the merged grid's query. Absent = the legacy type/visibility one. */
  filter?: IPeopleFilter;
  /** Face-count bound on the merged grid: "gt" = more than, "lt" = fewer than.
   *  Both are needed — an op with no `count` does nothing. */
  countOp?: "gt" | "lt";
  count?: number | string;
  type?: string;
  query?: string;
  visibility?: "all" | "visible" | "hidden";
}
export const listPeople = (filters: IPersonListFilters): Promise<IPeopleListResponse> => {
  return API.get(LIST_PEOPLE_PATH, filters).then((response) => {
    return {
      ...response,
      people: response.people.map(cleanUpPerson),
    }
  });
}

export const updatePerson = (id: string, data: Partial<{
  name: string;
  birthDate: string | null;
  isHidden: boolean;
}>) => {
  return API.put(UPDATE_PERSON_PATH(id), data)
}

export const searchPeople = (name: string) => {
  return API.get(SEARCH_PEOPLE_PATH, { name }).then((response) => response.map(cleanUpPerson));
}

export const mergePerson = (id: string, targetIds: string[]) => {
  return API.post(MERGE_PERSON_PATH(id), { ids: targetIds })
}

interface IListSimilarFacesParams {
  threshold: number;
  name: "nameless" | "tagged";
}
export const listSimilarFaces = (id: string, params: IListSimilarFacesParams) => {
  const { threshold, name } = params;
  return API.get(SIMILAR_FACES_PATH(id), { threshold: threshold, name: name })
    .then((response) => response.map((person: any) => cleanUpPerson(person, true)));
}