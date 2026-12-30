import type { Request, RequestHandler } from "express";
import multer from "multer";
import { MAX_PHOTO_BYTES } from "@shared/schema";
import { HttpError } from "./errors";

/** Looks at the bytes, because a file can call itself anything. */
const isJpeg = (file: Buffer) => file.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));

export const photosIn = (req: Request): Buffer[] => ((req.files ?? []) as Express.Multer.File[]).map((file) => file.buffer);

// One text comes with the photos of a room. All of it is held in memory, so without a limit one form could fill that.
const limits = { fileSize: MAX_PHOTO_BYTES, fields: 1, fieldSize: 20 * 1024 };

/** The one way in for photos, of people and of rooms. The app redraws each one first, see shrink-photo.ts. */
export const takePhotos = (field: string, most: number): RequestHandler[] => [
  multer({ storage: multer.memoryStorage(), limits: { ...limits, files: most } }).array(field, most),
  (req, _res, next) => next(photosIn(req).every(isJpeg) ? undefined : new HttpError(400, "Photos must be JPEG")),
];
