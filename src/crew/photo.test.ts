import { afterEach, describe, expect, it, vi } from "vitest";

// jsdom has no canvas, so the library is mocked: these tests cover our options and limits
const imageCompression = vi.hoisted(() => vi.fn());
vi.mock("browser-image-compression", () => ({ default: imageCompression }));

import { compressPhoto, PHOTO_MAX_BYTES, PhotoError } from "./photo";

const input = new File(["raw"], "camera.jpg", { type: "image/jpeg" });

function blobOf(bytes: number, type = "image/jpeg"): Blob {
  return new Blob([new Uint8Array(bytes)], { type });
}

afterEach(() => {
  imageCompression.mockReset();
});

describe("compressPhoto", () => {
  it("asks for about 100 KB, max 1024 px, JPEG, no EXIF and no CDN worker", async () => {
    imageCompression.mockResolvedValue(blobOf(90_000));
    await compressPhoto(input);
    expect(imageCompression).toHaveBeenCalledWith(input, {
      maxSizeMB: 0.1,
      maxWidthOrHeight: 1024,
      fileType: "image/jpeg",
      useWebWorker: false,
      preserveExif: false,
    });
  });

  it("returns the compressed JPEG", async () => {
    const out = blobOf(90_000);
    imageCompression.mockResolvedValue(out);
    await expect(compressPhoto(input)).resolves.toBe(out);
  });

  it("accepts a photo exactly at the bucket limit", async () => {
    imageCompression.mockResolvedValue(blobOf(PHOTO_MAX_BYTES));
    await expect(compressPhoto(input)).resolves.toBeInstanceOf(Blob);
  });

  it("rejects a photo over the bucket limit", async () => {
    imageCompression.mockResolvedValue(blobOf(PHOTO_MAX_BYTES + 1));
    await expect(compressPhoto(input)).rejects.toMatchObject({ name: "PhotoError", kind: "too_large" });
  });

  it("rejects a result that is not JPEG", async () => {
    imageCompression.mockResolvedValue(blobOf(1000, "image/png"));
    await expect(compressPhoto(input)).rejects.toBeInstanceOf(PhotoError);
    await expect(compressPhoto(input)).rejects.toMatchObject({ kind: "not_jpeg" });
  });

  it("passes on the library's error for a file it can't read", async () => {
    imageCompression.mockRejectedValue(new Error("The file given is not an image"));
    await expect(compressPhoto(input)).rejects.toThrow("not an image");
  });
});
