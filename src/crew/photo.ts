import imageCompression from "browser-image-compression";

// Refusal photos (ARCHITECTURE.md §8.2 step 2): about 100 KB, max 1024 px, JPEG.
// The check-photos bucket refuses anything that is not JPEG or is over 300 KB (§7),
// so a photo that misses those limits is rejected here instead of failing every sync.
export const PHOTO_MAX_BYTES = 307200;

const COMPRESSION_OPTIONS = {
  maxSizeMB: 0.1,
  maxWidthOrHeight: 1024,
  fileType: "image/jpeg",
  // The library's worker loads its script from a CDN; the main thread keeps the
  // app offline-first and sends nothing to a third party.
  useWebWorker: false,
  // Drop EXIF so no location or device data leaves the phone (RULES.md §7.6).
  preserveExif: false,
} as const;

export type PhotoErrorKind = "not_jpeg" | "too_large";

export class PhotoError extends Error {
  constructor(
    readonly kind: PhotoErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "PhotoError";
  }
}

/** Compresses a camera photo for upload. Throws PhotoError, or the library's error for a file it can't read. */
export async function compressPhoto(file: File): Promise<Blob> {
  const compressed = await imageCompression(file, COMPRESSION_OPTIONS);
  if (compressed.type !== "image/jpeg") {
    throw new PhotoError("not_jpeg", `compressed photo is ${compressed.type || "unknown type"}, not image/jpeg`);
  }
  if (compressed.size > PHOTO_MAX_BYTES) {
    throw new PhotoError("too_large", `compressed photo is ${compressed.size} bytes, limit ${PHOTO_MAX_BYTES}`);
  }
  return compressed;
}
