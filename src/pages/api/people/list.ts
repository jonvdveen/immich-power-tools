// Next.js API route support: https://nextjs.org/docs/api-routes/introduction
import { db } from "@/config/db";
import { getCurrentUser } from "@/handlers/serverUtils/user.utils";
import { getPeopleForList, IFaceReviewPeopleFilter, IPeopleListParams } from "@/lib/face-review/queries";
import { assetFaces, assets, exif, person } from "@/schema";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  isNotNull,
  isNull,
  lte,
  ne,
  sql,
  sum,
} from "drizzle-orm";
import type { NextApiRequest, NextApiResponse } from "next";

type ISortField = "assetCount" | "updatedAt" | "createdAt";

interface IQuery {
  page: number;
  perPage: number;
  type: string;
  maximumAssetCount: number;
  sort: ISortField;
  sortOrder: "asc" | "desc";
  query: string;
  visibility: "all" | "visible" | "hidden";
}

const REVIEW_FILTERS: IFaceReviewPeopleFilter[] = [
  "all", "named", "unnamed", "strangers", "hidden", "prebirth",
];
const SORTS: NonNullable<IPeopleListParams["sort"]>[] = [
  "faceCount", "assetCount", "name", "updatedAt",
];

/**
 * Two shapes share this endpoint.
 *
 * `?filter=` is the merged people grid: Face Review's six filters, both
 * counts, a real total. Anything else falls through to the original
 * `type`/`visibility` query, which the workflow condition editor, the shared
 * people dropdown and Find Assets still call. Those three are left on the old
 * path deliberately — the two filter vocabularies disagree about what "all"
 * means (see getPeopleForList), and quietly changing what a workflow's person
 * picker lists is not a UI change worth making by accident.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  try {
    const {
      page = 1,
      perPage = 60,
      maximumAssetCount: maxValue = 1000000,
      sort = "assetCount",
      sortOrder = "desc",
      type = "all",
      query = "",
      visibility = "all",
    } = req.query as any as IQuery;

    const currentUser = await getCurrentUser(req);

    const requestedFilter = req.query.filter as IFaceReviewPeopleFilter | undefined;
    if (requestedFilter && REVIEW_FILTERS.includes(requestedFilter)) {
      const requestedSort = req.query.sort as IPeopleListParams["sort"];
      // "more than N" / "fewer than N" faces. Presence-checked rather than
      // truthy-checked: "more than 0" is a real query.
      const countOp = req.query.countOp === "gt" || req.query.countOp === "lt" ? req.query.countOp : null;
      const rawCount = Number(req.query.count);
      const bound = countOp && Number.isFinite(rawCount) && rawCount >= 0 ? Math.floor(rawCount) : undefined;
      const { people, total } = await getPeopleForList(currentUser.id, {
        filter: requestedFilter,
        search: typeof req.query.query === "string" ? req.query.query : undefined,
        minFaceCount: countOp === "gt" ? bound : undefined,
        maxFaceCount: countOp === "lt" ? bound : undefined,
        sort: requestedSort && SORTS.includes(requestedSort) ? requestedSort : "faceCount",
        sortOrder: req.query.sortOrder === "asc" ? "asc" : "desc",
        page: Number(page) || 1,
        perPage: Number(perPage) || 60,
      });
      return res.status(200).json({ people, total });
    }

    const maximumAssetCount = !maxValue || maxValue <= 0 ? 1000000 : maxValue;

    const whereClause = and(
      isNull(assets.duplicateId),
      eq(assets.visibility, "timeline"),
      eq(assets.status, "active"),
      eq(assets.ownerId, currentUser.id),
      type === "all" ? undefined : (type === "nameless" ? eq(person.name, "") : ne(person.name, "")),
      query && query.length > 0 ? ilike(person.name, `%${query}%`) : undefined,
      visibility === "visible" ? eq(person.isHidden, false) : visibility === "hidden" ? eq(person.isHidden, true) : undefined
    );

    let dbQuery = db
      .select({
        id: person.id,
        name: person.name,
        birthDate: person.birthDate,
        isHidden: person.isHidden,
        updatedAt: person.updatedAt,
        assetCount: count(assetFaces.id),
      })
      .from(person)
      .leftJoin(assetFaces, eq(assetFaces.personId, person.id))
      .leftJoin(assets, eq(assets.id, assetFaces.assetId))
      .where(whereClause)
      .having(lte(count(assetFaces.id), maximumAssetCount))
      .groupBy(person.ownerId, person.id);

    let sortedQuery;
    if (sort === "assetCount") {
      sortedQuery = dbQuery.orderBy(
        sortOrder === "asc"
          ? asc(count(assetFaces.id))
          : desc(count(assetFaces.id))
      );
    } else if (sort === "updatedAt") {
      sortedQuery = dbQuery.orderBy(
        sortOrder === "asc" ? asc(person.updatedAt) : desc(person.updatedAt)
      );
    }
    const people = await dbQuery.limit(perPage).offset((page - 1) * perPage);

    return res.status(200).json({
      people,
      // Legacy callers ignore this; the merged grid uses the ?filter= branch
      // above, which returns the real count.
      total: people.length,
    });
  } catch (error: any) {
    res.status(500).json({
      error: error?.message,
    });
  }
}
