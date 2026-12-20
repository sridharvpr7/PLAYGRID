import { MAX_PLAYER_PHOTO_BYTES, validatePlayerPhotoDataUrl } from "../domain/validation.ts";

const ALLOWED_PHOTO_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp"
]);
const ALLOWED_EXT_RX = /\.(jpe?g|png|webp)$/i;
const MAX_RAW_UPLOAD_BYTES = 10 * 1024 * 1024;
const TARGET_MAX_DIMENSION = 320;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Could not read selected photo file."));
    reader.readAsDataURL(file);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement | null> {
  if (typeof Image === "undefined") return Promise.resolve(null);
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(value);
    };
    const img = new Image();
    const timer = window.setTimeout(() => finish(null), 2000);
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = src;
  });
}

function tryCompressWithCanvas(img: HTMLImageElement, mimeType: string): string | null {
  if (typeof document === "undefined") return null;
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;
  if (!width || !height) return null;

  const scale = Math.min(1, TARGET_MAX_DIMENSION / Math.max(width, height));
  const outW = Math.max(1, Math.round(width * scale));
  const outH = Math.max(1, Math.round(height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0, outW, outH);

  // Encode WebP/JPEG iteratively to keep stored image safely <= 300 KB
  const outputMime = mimeType === "image/png" ? "image/png" : mimeType === "image/webp" ? "image/webp" : "image/jpeg";
  const attempts: Array<{ mime: string; quality?: number }> =
    outputMime === "image/png"
      ? [
          { mime: "image/png" },
          { mime: "image/webp", quality: 0.85 },
          { mime: "image/jpeg", quality: 0.82 },
          { mime: "image/jpeg", quality: 0.65 }
        ]
      : [
          { mime: outputMime, quality: 0.86 },
          { mime: outputMime, quality: 0.72 },
          { mime: "image/jpeg", quality: 0.58 }
        ];

  for (const attempt of attempts) {
    const encoded =
      attempt.quality !== undefined
        ? canvas.toDataURL(attempt.mime, attempt.quality)
        : canvas.toDataURL(attempt.mime);
    const check = validatePlayerPhotoDataUrl(encoded);
    if (check.ok && check.value) {
      return check.value;
    }
  }
  return null;
}

/**
 * Validates, resizes, and compresses a player photo file for local IndexedDB storage.
 * Rejects SVG and unsafe file formats, enforcing <= 300 KB output size.
 */
export async function processPlayerPhotoFile(file: File): Promise<string> {
  const name = file.name.trim().toLowerCase();
  const type = file.type.trim().toLowerCase();

  if (type.includes("svg") || name.endsWith(".svg") || name.endsWith(".svgz")) {
    throw new Error("SVG files are not allowed. Upload a JPG, JPEG, PNG, or WebP photo.");
  }

  const mimeAllowed = ALLOWED_PHOTO_MIME_TYPES.has(type);
  const extAllowed = type === "" && ALLOWED_EXT_RX.test(name);
  if (!mimeAllowed && !extAllowed) {
    throw new Error("Unsupported format. Upload a JPG, JPEG, PNG, or WebP photo.");
  }

  if (file.size > MAX_RAW_UPLOAD_BYTES) {
    throw new Error("Selected image file exceeds the 10 MB upload limit.");
  }

  const rawDataUrl = await readFileAsDataUrl(file);
  const img = await loadHtmlImage(rawDataUrl);
  if (img) {
    const compressed = tryCompressWithCanvas(img, type || "image/jpeg");
    if (compressed) {
      return compressed;
    }
  }

  const fallbackCheck = validatePlayerPhotoDataUrl(rawDataUrl);
  if (fallbackCheck.ok && fallbackCheck.value) {
    return fallbackCheck.value;
  }

  throw new Error(
    fallbackCheck.error ??
      `Player photo exceeds ${Math.round(MAX_PLAYER_PHOTO_BYTES / 1024)} KB after compression.`
  );
}
