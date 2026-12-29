import multer from "multer";
import { MAX_LISTING_PHOTO_BYTES, MAX_LISTING_PHOTOS } from "@shared/schema";
import { HttpError } from "./errors";

// SVG is left out on purpose: it can carry scripts.
const imageTypes = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/heic", "image/heif"]);

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (imageTypes.has(file.mimetype)) cb(null, true);
    else cb(new HttpError(400, "Photos must be PNG, JPEG, WebP, GIF or HEIC"));
  },
});

export const listingPhotoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_LISTING_PHOTO_BYTES, files: MAX_LISTING_PHOTOS, fieldSize: 200 * 1024 },
}).array("photos");

/** Looks at the bytes, because a file can call itself anything. */
export const isJpeg = (file: Buffer) => file.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
