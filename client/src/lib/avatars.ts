// Deep enough for white initials to be readable across the whole gradient.
export const avatarColors = {
  blue: "from-blue-600 to-blue-800",
  emerald: "from-emerald-700 to-cyan-700",
  purple: "from-purple-600 to-pink-600",
  orange: "from-orange-700 to-red-600",
  indigo: "from-indigo-600 to-purple-600",
  green: "from-green-700 to-emerald-700",
  pink: "from-pink-600 to-rose-700",
  teal: "from-teal-700 to-cyan-700",
};

export function avatarColor(name?: string | null): string {
  return avatarColors[name as keyof typeof avatarColors] ?? avatarColors.blue;
}

/** What the server takes for a profile photo. */
export const photoTypes = "image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif";

export function checkPhoto(file: File): File {
  if (!photoTypes.split(",").includes(file.type)) throw new Error("Photos must be PNG, JPEG, WebP, GIF or HEIC.");
  if (file.size > 5 * 1024 * 1024) throw new Error("That photo is over 5 MB. Please choose a smaller one.");
  return file;
}
