import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Camera, Palette, Upload, X } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { BusyButton, Fleeting } from "@/lib/focus";
import { getProfileInitials } from "@/lib/nameUtils";
import { apiRequest } from "@/lib/queryClient";
import { avatarColor, shrinkAvatar, uploadAvatar, useCanUploadAvatar } from "@/lib/avatars";
import { Confirm } from "./confirm";
import { ProfileColorPicker } from "./ProfileColorPicker";

interface AvatarUser {
  firstName: string | null;
  lastName: string | null;
  email?: string | null;
  profileImageUrl: string | null;
  profileColor: string | null;
}

interface QuickAvatarProps {
  /** Missing when the person's details are not known. */
  user?: AvatarUser | null;
  size?: keyof typeof sizeClasses;
  className?: string;
}

const sizeClasses = {
  sm: "w-8 h-8 text-xs",
  md: "w-10 h-10 text-sm",
  lg: "w-16 h-16 text-lg",
  xl: "w-20 h-20 text-2xl",
};

/** Someone's photo, or their initials. Their name is always written beside it. */
export function QuickAvatar({ user, size = "md", className = "" }: QuickAvatarProps) {
  return (
    <Avatar aria-hidden className={`${sizeClasses[size]} ${className}`}>
      {user?.profileImageUrl && <AvatarImage src={user.profileImageUrl} alt="" />}
      <AvatarFallback className={`bg-gradient-to-br ${avatarColor(user?.profileColor)} text-white font-bold border-0`}>
        {getProfileInitials(user?.firstName ?? null, user?.lastName ?? null, user?.email)}
      </AvatarFallback>
    </Avatar>
  );
}

const menuItem = "file-pick w-full min-h-11 flex items-center px-3 rounded-xl text-sm font-medium cursor-pointer";
const menuItemStyle = { background: "var(--surface-secondary)", border: "1px solid var(--border)", color: "var(--text-primary)" };

/** Your own avatar, with a menu to change the photo or color. */
export function ProfileAvatar({ user }: { user: AvatarUser }) {
  const [menu, setMenu] = useState<"closed" | "options" | "colors">("closed");
  const queryClient = useQueryClient();
  const canUpload = useCanUploadAvatar();
  // Without either there is only the color to choose, so the menu goes straight there.
  const hasPhotoOptions = canUpload || !!user.profileImageUrl;
  const ButtonIcon = hasPhotoOptions ? Camera : Palette;

  const change = useMutation({
    mutationFn: async (next: { color: string } | { upload: File } | { remove: string }) => {
      if ("color" in next) return apiRequest("PATCH", "/api/user", { profileColor: next.color });
      if ("remove" in next) return apiRequest("DELETE", "/api/user/profile-image", { photo: next.remove });
      return uploadAvatar(await shrinkAvatar(next.upload));
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/user"] });
      queryClient.invalidateQueries({ queryKey: ["/api/households/current"] });
      setMenu("closed");
    },
  });

  const isOpen = menu !== "closed";
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!isOpen) return;
    // While it asks about removing the photo, every press belongs to that question.
    const handlePress = ({ target }: PointerEvent) => {
      if (!box.current!.contains(target as Node) && !document.querySelector("[role=alertdialog]")) setMenu("closed");
    };
    // Wherever the focus is: Safari gives none to a button that is clicked. That question takes the key for itself.
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setMenu("closed");
    };
    document.addEventListener("pointerdown", handlePress);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePress);
      document.removeEventListener("keydown", handleKey);
    };
  }, [isOpen]);

  return (
    <div ref={box} className="relative inline-block">
      <QuickAvatar user={user} size="xl" className="rounded-3xl" />
      <BusyButton
        aria-label={hasPhotoOptions ? "Change photo or color" : "Change color"}
        aria-expanded={isOpen}
        isBusy={change.isPending}
        onClick={() => setMenu(isOpen ? "closed" : hasPhotoOptions ? "options" : "colors")}
        className="absolute -bottom-3 -right-3 w-11 h-11 flex items-center justify-center rounded-full"
      >
        <span className="w-8 h-8 rounded-full flex items-center justify-center bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 shadow-lg">
          {change.isPending ? (
            <span className="w-3 h-3 border border-gray-300 border-t-blue-500 rounded-full animate-spin" />
          ) : (
            <ButtonIcon size={14} aria-hidden />
          )}
        </span>
      </BusyButton>

      {isOpen && (
        <Fleeting
          className="absolute top-full left-0 mt-3 rounded-2xl shadow-lg p-3 z-50 min-w-56 space-y-2"
          style={{ background: "var(--popover-surface)", border: "1px solid var(--border-strong)" }}
        >
          {menu === "options" ? (
            <>
              {canUpload && (
                <label className={menuItem} style={menuItemStyle}>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={(event) => {
                      const photo = event.target.files?.[0];
                      event.target.value = "";
                      if (photo) change.mutate({ upload: photo });
                    }}
                  />
                  <Upload className="w-4 h-4 mr-2" aria-hidden />
                  Upload Photo
                </label>
              )}
              {user.profileImageUrl && (
                <Confirm
                  trigger={
                    <button type="button" className={menuItem} style={{ ...menuItemStyle, color: "var(--negative)" }}>
                      <X className="w-4 h-4 mr-2" aria-hidden />
                      Remove Photo
                    </button>
                  }
                  title="Remove your photo?"
                  description="Your initials show instead."
                  action="Remove photo"
                  onConfirm={() => change.mutate({ remove: user.profileImageUrl! })}
                />
              )}
              <button type="button" className={menuItem} style={menuItemStyle} onClick={() => setMenu("colors")}>
                <Palette className="w-4 h-4 mr-2" aria-hidden />
                Change Color
              </button>
            </>
          ) : (
            <ProfileColorPicker autoFocus={hasPhotoOptions} selectedColor={user.profileColor} onColorChange={(color) => change.mutate({ color })} />
          )}
        </Fleeting>
      )}
    </div>
  );
}
