import { ENV } from "@/config/environment";

export const POWER_TOOLS_TAG_NAME = "immich-power-tools";
export const DEVICE_ID = "immich-power-tools";

export type HeadersRecord = Record<string, string>;

interface ImmichTagResponse {
  id: string;
  name: string;
}

/**
 * Resolve a tag name to a tag, creating it if it doesn't exist yet.
 *
 * `PUT /tags` is Immich's upsert. `POST /tags` 400s when the name already
 * exists — the common case on every import after the first — and it rejects
 * "/" in a name, so it can't address a nested tag either. The upsert does
 * both, and takes a full path like "Imported/Grandma".
 */
export const ensureTagByName = async (name: string, headers: HeadersRecord) => {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("A tag name is required");

  const response = await fetch(`${ENV.IMMICH_URL}/api/tags`, {
    method: "PUT",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ tags: [trimmed] }),
  });
  if (!response.ok) {
    throw new Error(`Failed to create or find the tag "${trimmed}"`);
  }
  const tags = (await response.json()) as ImmichTagResponse[];
  const tag = tags?.[0];
  if (!tag?.id) throw new Error(`Immich returned no tag for "${trimmed}"`);
  return tag;
};

/** The fixed tag the legacy synchronous upload routes still apply. */
export const ensurePowerToolsTag = (headers: HeadersRecord) =>
  ensureTagByName(POWER_TOOLS_TAG_NAME, headers);

/**
 * The tag to put on everything in this import, or null for none.
 *
 * `tagName` is what the page sends now: a name the user typed, empty meaning
 * "don't tag". Jobs queued before that field existed carry `tagAssets`
 * instead, where true meant the hardcoded immich-power-tools tag — still
 * honoured, so a job queued across an upgrade does what was actually asked.
 *
 * A failure here is logged, not thrown: an untagged photo is a far better
 * outcome than an import that stops partway.
 */
export const resolveImportTagId = async (
  importData: Record<string, unknown>,
  headers: HeadersRecord,
  logPrefix: string
): Promise<string | null> => {
  const name =
    typeof importData.tagName === "string"
      ? importData.tagName.trim()
      : importData.tagAssets !== false
        ? POWER_TOOLS_TAG_NAME
        : "";
  if (!name) return null;

  try {
    return (await ensureTagByName(name, headers)).id;
  } catch (err) {
    console.warn(`${logPrefix} Could not create or find the tag "${name}"; importing untagged`, err);
    return null;
  }
};

export const inferAssetTypeFromName = (fileName: string): "IMAGE" | "VIDEO" => {
  const extension = fileName.split(".").pop()?.toLowerCase();
  if (!extension) return "IMAGE";
  switch (extension) {
    case "mp4":
    case "mov":
    case "m4v":
    case "avi":
    case "mkv":
    case "webm":
    case "3gp":
    case "3g2":
    case "mts":
    case "m2ts":
      return "VIDEO";
    default:
      return "IMAGE";
  }
};

export const parseFileNameFromDisposition = (disposition?: string | null): string | null => {
  if (!disposition) return null;
  const match = disposition.match(/filename\*?=([^;]+)/i);
  if (!match || !match[1]) return null;
  const value = match[1].trim().replace(/^UTF-8''/i, "").replace(/^"|"$/g, "").replace(/^'|'$/g, "");
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

export const guessContentType = (fileName: string): string => {
  const extension = fileName.toLowerCase().split(".").pop();
  switch (extension) {
    case "jpg":
    case "jpeg":
    case "jfif":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "heic":
      return "image/heic";
    case "heif":
      return "image/heif";
    case "webp":
      return "image/webp";
    case "gif":
      return "image/gif";
    case "tif":
    case "tiff":
      return "image/tiff";
    case "bmp":
      return "image/bmp";
    case "mp4":
    case "m4v":
      return "video/mp4";
    case "mov":
      return "video/quicktime";
    case "avi":
      return "video/x-msvideo";
    case "mkv":
      return "video/x-matroska";
    case "webm":
      return "video/webm";
    case "3gp":
    case "3g2":
      return "video/3gpp";
    case "mts":
    case "m2ts":
      return "video/MP2T";
    default:
      return "application/octet-stream";
  }
};

export const createImmichAlbum = async (albumName: string, headers: HeadersRecord): Promise<string> => {
  const response = await fetch(`${ENV.IMMICH_URL}/api/albums`, {
    method: "POST",
    headers,
    body: JSON.stringify({ albumName }),
  });
  if (!response.ok) {
    if (response.status === 403) {
      throw new Error(`Your API key does not have permission to create albums. Try importing without creating an album, or use an API key with album.create permission.`);
    }
    const body = await response.text().catch(() => "");
    throw new Error(`Failed to create album "${albumName}" (status ${response.status}): ${body || "Unknown error"}`);
  }
  const album = await response.json().catch(() => null);
  const albumId = album?.id;
  if (!albumId || typeof albumId !== "string") {
    throw new Error("Immich album creation response did not include an id");
  }
  return albumId;
};

export const addAssetToAlbum = async (albumId: string, assetId: string, headers: HeadersRecord): Promise<void> => {
  const response = await fetch(`${ENV.IMMICH_URL}/api/albums/${albumId}/assets`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ ids: [assetId] }),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `Failed to attach asset ${assetId} to album ${albumId} (status ${response.status}): ${body || "Unknown error"}`
    );
  }
};

export interface SharedAssetPayload {
  id: string;
  originalFileName?: string;
  type: string;
  fileCreatedAt?: string | null;
  localDateTime?: string | null;
  duration?: string | null;
  isFavorite?: boolean;
  isArchived?: boolean;
}

export interface DownloadedAssetPayload {
  buffer: Buffer;
  fileName: string;
  contentType: string | null;
}

/**
 * A timestamp Immich 3.x will accept.
 *
 * Its upload DTO now demands a full ISO 8601 datetime *with* a zone — `Z` or
 * `±HH:MM`. Shared-link responses hand back naive values like
 * "2026-08-14T18:39:58.74", which older Immich took and 3.2.0 rejects with
 * "expected ISO 8601 datetime string, received string", failing every upload.
 *
 * A bare value is read as UTC, which is what the `fileCreatedAt` column means;
 * anything unparseable falls back to now, because a photo landing with the
 * wrong date beats a photo not landing.
 */
export const toIsoInstant = (value: string | null | undefined): string => {
  if (!value) return new Date().toISOString();
  const trimmed = value.trim();
  // Already zoned? Trust it, but round-trip so the format is canonical.
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/.test(trimmed) ? trimmed : `${trimmed}Z`;
  const parsed = new Date(zoned);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
};

export const uploadAssetBuffer = async (
  asset: SharedAssetPayload,
  payload: DownloadedAssetPayload,
  uploadHeaders: HeadersRecord,
  jsonHeaders: HeadersRecord,
  tagId?: string
): Promise<string> => {
  const fileType = asset.type ?? inferAssetTypeFromName(payload.fileName);
  const resolvedFileName = payload.fileName || asset.originalFileName || `${asset.id}.bin`;
  const contentType = payload.contentType ?? guessContentType(resolvedFileName);
  const uint8Array = new Uint8Array(payload.buffer.byteLength);
  uint8Array.set(payload.buffer);
  const blob = new Blob([uint8Array.buffer], { type: contentType });
  const createdAt = toIsoInstant(asset.fileCreatedAt ?? asset.localDateTime);
  const modifiedAt = toIsoInstant(asset.localDateTime ?? asset.fileCreatedAt) || createdAt;

  const formData = new FormData();
  formData.set("fileCreatedAt", createdAt);
  formData.set("fileModifiedAt", modifiedAt);
  formData.set("fileType", fileType);
  formData.set("assetData", blob, resolvedFileName);
  if (asset.isArchived) formData.set("visibility", "archive");
  if (asset.isFavorite) formData.set("isFavorite", String(asset.isFavorite));

  const uploadResponse = await fetch(`${ENV.IMMICH_URL}/api/assets`, {
    method: "POST",
    headers: uploadHeaders,
    body: formData,
  });

  if (!uploadResponse.ok) {
    const body = await uploadResponse.text().catch(() => "");
    throw new Error(
      `Upload failed for ${asset.originalFileName ?? asset.id} (status ${uploadResponse.status}): ${body || "Unknown error"}`
    );
  }

  const uploaded = await uploadResponse.json();
  const uploadedId = uploaded?.id;
  if (!uploadedId) {
    throw new Error("Immich upload response did not include an asset id");
  }

  if (tagId) {
    await tagAssetWithPowerTools(tagId, uploadedId, jsonHeaders);
  }
  return uploadedId;
};

export const fetchSourceAssetChecksum = async (
  origin: string,
  assetId: string,
  key: string
): Promise<string | null> => {
  try {
    const res = await fetch(
      `${origin}/api/assets/${assetId}?key=${encodeURIComponent(key)}`,
      { headers: { accept: "application/json" } }
    );
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return typeof data?.checksum === "string" ? data.checksum : null;
  } catch {
    return null;
  }
};

export const findExistingAssetIds = async (
  targetJsonHeaders: HeadersRecord,
  items: { id: string; checksum: string }[]
): Promise<Set<string>> => {
  const existing = new Set<string>();
  if (items.length === 0) return existing;
  try {
    const res = await fetch(`${ENV.IMMICH_URL}/api/assets/bulk-upload-check`, {
      method: "POST",
      headers: targetJsonHeaders,
      body: JSON.stringify({ assets: items }),
    });
    if (!res.ok) {
      console.warn(`[import] bulk-upload-check failed (status ${res.status})`);
      return existing;
    }
    const data = await res.json().catch(() => ({}));
    for (const result of data?.results ?? []) {
      if (result?.action === "reject" && result?.reason === "duplicate" && typeof result?.id === "string") {
        existing.add(result.id);
      }
    }
  } catch (error) {
    console.warn("[import] bulk-upload-check error", error);
  }
  return existing;
};

export const tagAssetWithPowerTools = async (
  tagId: string,
  assetId: string,
  headers: HeadersRecord
) => {
  const taggingHeaders: HeadersRecord = {
    ...headers,
    "Content-Type": "application/json",
    Accept: "application/json",
  };

  const tagResponse = await fetch(`${ENV.IMMICH_URL}/api/tags/assets`, {
    method: "PUT",
    headers: taggingHeaders,
    body: JSON.stringify({ tagIds: [tagId], assetIds: [assetId] }),
  });

  if (!tagResponse.ok) {
    const errorBody = await tagResponse.text().catch(() => "");
    throw new Error(
      `Failed to tag uploaded asset (status ${tagResponse.status}): ${errorBody || "Unknown error"}`
    );
  }
};