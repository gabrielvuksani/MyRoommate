import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "./queryClient";
import { shrinkPhoto } from "./shrink-photo";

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

/** Whether this server can keep profile photos. */
export function useCanUploadAvatar(): boolean {
  const { data } = useQuery<{ available: boolean }>({ queryKey: ["/api/user/profile-image"] });
  return data?.available ?? false;
}

/** Large enough for the biggest one on the sharpest screen. */
const AVATAR_SIDE = 512;
export const shrinkAvatar = (file: File): Promise<Blob> => shrinkPhoto(file, AVATAR_SIDE);

/** Sends a photo from shrinkAvatar. */
export function uploadAvatar(photo: Blob): Promise<Response> {
  const form = new FormData();
  form.append("profileImage", photo, "photo.jpg");
  return apiRequest("POST", "/api/user/profile-image", form);
}
