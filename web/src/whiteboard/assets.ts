import { workspaceDb } from "@/workspace/db";

const urlCache = new Map<string, string>();

export function putAssetUrl(assetId: string, blob: Blob): string {
  const existing = urlCache.get(assetId);
  if (existing) {
    return existing;
  }
  const url = URL.createObjectURL(blob);
  urlCache.set(assetId, url);
  return url;
}

export function getCachedAssetUrl(assetId: string): string | null {
  return urlCache.get(assetId) ?? null;
}

export async function loadAssetUrl(
  notebookId: string,
  assetId: string,
): Promise<string | null> {
  const cached = urlCache.get(assetId);
  if (cached) {
    return cached;
  }
  const blob = await workspaceDb.getAsset(notebookId, assetId);
  if (!blob) {
    return null;
  }
  return putAssetUrl(assetId, blob);
}

export function clearAssetUrls(): void {
  for (const url of urlCache.values()) {
    URL.revokeObjectURL(url);
  }
  urlCache.clear();
}
