import { sql } from "drizzle-orm";
import type { NextApiRequest, NextApiResponse } from "next";

import { db } from "@/config/db";
import { getCurrentUser } from "@/handlers/serverUtils/user.utils";

/**
 * Everything the database knows about one asset, in a single round trip.
 *
 * Deliberately separate from `[id]/detail.ts`, which the asset info panel and
 * Rate & Cull already depend on — that one is a deliberately small payload on
 * a hot path, and widening it would make every card in those screens carry
 * face boxes and OCR quads they never draw.
 *
 * Visible for assets you own and for a partner's assets shared with you: the
 * De-Duplicator puts partner copies on screen, and "why is this a match?" is
 * exactly the question this page answers. Person NAMES are always read from
 * the viewer's own `person` rows — since Immich 3.x a cluster carries one row
 * per user who named it, so an unscoped join would show someone else's name.
 */

/** Nearest neighbours to show under "Visually similar". */
const SIMILAR_LIMIT = 8;
/** OCR quads returned for the overlay. Beyond this the picture is unreadable
 *  anyway — the full text is returned separately and completely. */
const OCR_BOX_LIMIT = 400;

const one = async (query: any) => (await db.execute(query)).rows?.[0] ?? null;
const many = async (query: any) => (await db.execute(query)).rows ?? [];

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const currentUser = await getCurrentUser(req);
  if (!currentUser?.id) return res.status(401).json({ error: "Not authenticated" });
  const viewerId = currentUser.id;
  const { id } = req.query as { id: string };
  if (!id) return res.status(400).json({ error: "Asset id is required" });

  // A malformed id would make every ::uuid cast below throw a 500; a 400 is
  // the honest answer to "that isn't an asset id".
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return res.status(400).json({ error: "That is not a valid asset id" });
  }

  try {
    const asset: any = await one(sql`
      SELECT a.id::text, a."ownerId"::text AS "ownerId",
             COALESCE(NULLIF(u.name, ''), u.email) AS "ownerName",
             u.id = ${viewerId}::uuid AS "isMine",
             a.type, a."originalPath", a."originalFileName",
             a."isFavorite", a."isOffline", a."isExternal", a."isEdited",
             a.visibility, a.status, a.duration,
             a.width, a.height,
             encode(a.checksum, 'hex') AS checksum, a."checksumAlgorithm",
             a."libraryId"::text AS "libraryId",
             a."stackId"::text   AS "stackId",
             a."duplicateId"::text AS "duplicateId",
             a."livePhotoVideoId"::text AS "livePhotoVideoId",
             a."fileCreatedAt", a."fileModifiedAt", a."localDateTime",
             a."createdAt", a."updatedAt", a."deletedAt"
        FROM "asset" a
        JOIN "user" u ON u.id = a."ownerId"
       WHERE a.id = ${id}::uuid
    `);

    if (!asset) return res.status(404).json({ error: "No such asset" });

    // Yours, or a partner's shared with you. Anything else is somebody's
    // private photo and this endpoint should not describe it.
    if (!asset.isMine) {
      const shared = await one(sql`
        SELECT 1 FROM "partner"
         WHERE "sharedById" = ${asset.ownerId}::uuid AND "sharedWithId" = ${viewerId}::uuid
      `);
      if (!shared) return res.status(403).json({ error: "That asset is not yours and is not shared with you" });
    }

    const [exifRow, jobs, files, faces, tags, albums, ocrText, ocrBoxes, similar, stack, duplicates, metadata] =
      await Promise.all([
        one(sql`SELECT * FROM "asset_exif" WHERE "assetId" = ${id}::uuid`),

        one(sql`SELECT "metadataExtractedAt", "facesRecognizedAt", "duplicatesDetectedAt", "ocrAt"
                  FROM "asset_job_status" WHERE "assetId" = ${id}::uuid`),

        many(sql`SELECT type, path, "isEdited", "isProgressive", "isTransparent", "updatedAt"
                   FROM "asset_file" WHERE "assetId" = ${id}::uuid ORDER BY type`),

        // Person name comes from the VIEWER's naming of the cluster.
        many(sql`
          SELECT f.id::text,
                 f."personGroupId"::text AS "personId",
                 NULLIF(TRIM(p.name), '') AS "personName",
                 p."isHidden" AS "personHidden",
                 f."sourceType"::text AS "sourceType",
                 f."isVisible", f."boundingBoxX1" AS x1, f."boundingBoxY1" AS y1,
                 f."boundingBoxX2" AS x2, f."boundingBoxY2" AS y2,
                 f."imageWidth" AS "refWidth", f."imageHeight" AS "refHeight"
            FROM "asset_face" f
            LEFT JOIN "person" p
              ON p."personGroupId" = f."personGroupId" AND p."ownerId" = ${viewerId}::uuid
           WHERE f."assetId" = ${id}::uuid AND f."deletedAt" IS NULL
           ORDER BY (f."boundingBoxX2" - f."boundingBoxX1") * (f."boundingBoxY2" - f."boundingBoxY1") DESC
        `),

        many(sql`SELECT t.id::text, t.value, t.color
                   FROM "tag_asset" ta JOIN "tag" t ON t.id = ta."tagId"
                  WHERE ta."assetId" = ${id}::uuid ORDER BY t.value`),

        many(sql`SELECT al.id::text, al."albumName" AS name,
                        (SELECT count(*)::int FROM "album_asset" x WHERE x."albumId" = al.id) AS "assetCount"
                   FROM "album_asset" aa JOIN "album" al ON al.id = aa."albumId"
                  WHERE aa."assetId" = ${id}::uuid ORDER BY al."albumName"`),

        one(sql`SELECT text FROM "ocr_search" WHERE "assetId" = ${id}::uuid`),

        many(sql`SELECT text, "boxScore", "textScore", x1, y1, x2, y2, x3, y3, x4, y4
                   FROM "asset_ocr"
                  WHERE "assetId" = ${id}::uuid AND "isVisible" = true
                  ORDER BY y1, x1 LIMIT ${OCR_BOX_LIMIT}`),

        // Exact scan, not the ANN index: `clip_index` finds the nearest rows
        // across every account on the instance and only then gets filtered by
        // owner, which on a shared server returns a near-empty list. Measured
        // at ~70ms exact over this library, so the index buys nothing here.
        many(sql`
          SELECT n.id::text, n."originalFileName",
                 round((s2.embedding <=> s1.embedding)::numeric, 4) AS distance
            FROM "smart_search" s1
            JOIN "smart_search" s2 ON s2."assetId" <> s1."assetId"
            JOIN "asset" n ON n.id = s2."assetId"
           WHERE s1."assetId" = ${id}::uuid
             AND n."ownerId" = ${asset.ownerId}::uuid
             AND n."deletedAt" IS NULL AND n.visibility IN ('timeline', 'archive')
           ORDER BY s2.embedding <=> s1.embedding
           LIMIT ${SIMILAR_LIMIT}
        `),

        asset.stackId
          ? one(sql`SELECT s.id::text, s."primaryAssetId"::text AS "primaryAssetId",
                           (SELECT count(*)::int FROM "asset" x WHERE x."stackId" = s.id) AS "count"
                      FROM "stack" s WHERE s.id = ${asset.stackId}::uuid`)
          : Promise.resolve(null),

        asset.duplicateId
          ? many(sql`SELECT id::text, "originalFileName" FROM "asset"
                      WHERE "duplicateId" = ${asset.duplicateId}::uuid AND id <> ${id}::uuid
                        AND "deletedAt" IS NULL ORDER BY "originalFileName"`)
          : Promise.resolve([]),

        many(sql`SELECT key, value FROM "asset_metadata" WHERE "assetId" = ${id}::uuid ORDER BY key`),
      ]);

    // Strip the join key and the plumbing columns — everything left is real
    // EXIF and gets rendered generically, so a column Immich adds later shows
    // up here without a code change.
    const exifAll: Record<string, unknown> = { ...(exifRow || {}) };
    for (const k of ["assetId", "updateId", "updatedAt"]) delete exifAll[k];

    const w = Number(asset.width) || 0;
    const h = Number(asset.height) || 0;
    const longEdge = Math.max(w, h);
    const shortEdge = Math.min(w, h);

    return res.status(200).json({
      asset,
      exif: exifRow || null,
      exifAll,
      derived: {
        width: w,
        height: h,
        megapixels: w && h ? +((w * h) / 1e6).toFixed(1) : null,
        ratio: shortEdge ? +(longEdge / shortEdge).toFixed(3) : null,
        orientationRaw: (exifRow as any)?.orientation ?? null,
        // asset.width/height are already rotation-corrected by Immich, so the
        // EXIF pair differing from them is the signal that this photo is
        // stored rotated — worth surfacing, it explains a lot of odd results.
        sensorWidth: (exifRow as any)?.exifImageWidth ?? null,
        sensorHeight: (exifRow as any)?.exifImageHeight ?? null,
      },
      jobs: jobs || null,
      files,
      faces,
      tags,
      albums,
      ocr: { text: (ocrText as any)?.text ?? null, boxes: ocrBoxes, truncated: ocrBoxes.length >= OCR_BOX_LIMIT },
      similar,
      stack,
      duplicates,
      metadata,
    });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message });
  }
}
