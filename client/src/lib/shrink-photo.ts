import { MAX_PHOTO_BYTES } from "@shared/rules";

/** Fills a phone or a laptop. */
const ROOM_SIDE = 1600;

/**
 * Redraws a photo as a smaller JPEG. The copy holds only the picture, so the
 * place and camera details that phones put inside photos stay behind. Every
 * photo goes through here before it is sent, because anyone may get to see it.
 */
export async function shrinkPhoto(file: File, maxSide = ROOM_SIDE): Promise<Blob> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!image) throw new Error(`“${file.name}” could not be opened. Try a JPEG or PNG.`);

  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#ffffff"; // JPEG has no see-through parts.
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();

  for (const quality of [0.85, 0.7, 0.5, 0.3]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= MAX_PHOTO_BYTES) return blob;
  }
  throw new Error(`“${file.name}” is still too large. Try another photo.`);
}
