import { sql } from "drizzle-orm";
import type { NextApiRequest, NextApiResponse } from "next";

import { db } from "@/config/db";
import { getCurrentUser } from "@/handlers/serverUtils/user.utils";

/**
 * Find an asset to inspect: by filename fragment, by pasted id, or just the
 * most recent ones. Small on purpose — Image Info's front door, not a search
 * engine. Find Assets is the search engine.
 */

const LIMIT = 48;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const currentUser = await getCurrentUser(req);
  if (!currentUser?.id) return res.status(401).json({ error: "Not authenticated" });

  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";

  try {
    // A pasted id wins over a filename match — if someone pastes a uuid they
    // want that exact asset, and it may well not be theirs (a partner's copy
    // from the De-Duplicator, say), which full-info decides on its own.
    if (UUID.test(q)) {
      const { rows } = await db.execute(sql`
        SELECT id::text, "originalFileName", "localDateTime"
          FROM "asset" WHERE id = ${q}::uuid
      `);
      return res.status(200).json({ assets: rows, exact: rows.length > 0 });
    }

    const filter = q
      ? sql`AND a."originalFileName" ILIKE ${"%" + q.replace(/([\\%_])/g, "\\$1") + "%"}`
      : sql``;

    const { rows } = await db.execute(sql`
      SELECT a.id::text, a."originalFileName", a."localDateTime"
        FROM "asset" a
       WHERE a."ownerId" = ${currentUser.id}
         AND a."deletedAt" IS NULL
         AND a.visibility IN ('timeline', 'archive')
         ${filter}
       ORDER BY a."localDateTime" DESC NULLS LAST
       LIMIT ${LIMIT}
    `);

    return res.status(200).json({ assets: rows, exact: false });
  } catch (error: any) {
    return res.status(500).json({ error: error?.message });
  }
}
