import { useState } from "react";
import type { AssetKind } from "@shared/types";
import { assetUrl, thumbUrl } from "../lib/ui";

// MuseMulti v3.1 — thumbnail for a finished local file: images show their local thumb, videos show their poster
// frame through a muted <video preload="metadata"> over the local muse-media:// file. Local files only, never the
// network; the caller keeps its old click behaviour (open the file, or the lightbox) on the wrapping button.

export function MediaThumb({ assetId, kind, className }: { assetId: string; kind: AssetKind; className?: string }) {
  const [videoBroken, setVideoBroken] = useState(false);
  if (kind === "video" && !videoBroken) {
    return <video key={assetId} src={assetUrl(assetId)} poster={thumbUrl(assetId)} preload="metadata" muted playsInline onError={() => setVideoBroken(true)} className={className} data-thumb="video" aria-hidden />;
  }
  return <img src={thumbUrl(assetId)} alt="" loading="lazy" decoding="async" draggable={false} className={className} data-thumb={kind} />;
}
