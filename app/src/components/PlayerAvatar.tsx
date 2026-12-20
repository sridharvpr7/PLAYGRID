import { useEffect, useState } from "react";
import { validatePlayerPhotoDataUrl } from "../domain/validation.ts";

export type PlayerAvatarSize = "xs" | "sm" | "md" | "lg" | "xl";

export interface PlayerAvatarProps {
  name: string;
  jnum?: string;
  photoDataUrl?: string;
  size?: PlayerAvatarSize;
  className?: string;
}

function getPlayerInitials(name: string, jnum?: string): string {
  const cleaned = name.trim();
  if (!cleaned) return jnum ? `#${jnum.slice(0, 2)}` : "?";
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return cleaned.slice(0, 2).toUpperCase();
}

export function PlayerAvatar({
  name,
  jnum,
  photoDataUrl,
  size = "md",
  className = ""
}: PlayerAvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const checked = validatePlayerPhotoDataUrl(photoDataUrl);
  const safeSrc = checked.ok ? checked.value : undefined;

  useEffect(() => {
    setImgFailed(false);
  }, [safeSrc]);

  if (safeSrc && !imgFailed) {
    return (
      <img
        src={safeSrc}
        alt={name}
        className={`player-avatar player-avatar-${size} ${className}`.trim()}
        onError={() => setImgFailed(true)}
      />
    );
  }

  return (
    <span
      className={`player-avatar player-avatar-fallback player-avatar-${size} ${className}`.trim()}
      aria-hidden="true"
    >
      {getPlayerInitials(name, jnum)}
    </span>
  );
}
