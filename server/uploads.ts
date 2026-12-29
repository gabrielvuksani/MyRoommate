import multer from "multer";
import { HttpError } from "./http";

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
