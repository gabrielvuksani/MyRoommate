import { useEffect, useMemo, useRef, useState } from "react";
import { Upload, X } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { avatarColor, useCanUploadAvatar } from "@/lib/avatars";
import { goTo } from "@/lib/focus";
import { getProfileInitials } from "@/lib/nameUtils";
import { ProfileColorPicker } from "./ProfileColorPicker";

interface SignupAvatarSelectorProps {
  firstName: string;
  lastName: string;
  email: string;
  profileColor: string;
  profileImage: Blob | null;
  isPreparing: boolean;
  onColorChange: (color: string) => void;
  onImageChange: (file: File | null) => void;
}

const action = "file-pick w-full min-h-11 flex items-center justify-center px-3 rounded-xl text-sm font-medium cursor-pointer";
const actionStyle = { background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text-primary)" };

export function SignupAvatarSelector(props: SignupAvatarSelectorProps) {
  const { firstName, lastName, email, profileColor, profileImage, isPreparing, onColorChange, onImageChange } = props;
  const canUpload = useCanUploadAvatar();
  const [showColors, setShowColors] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const preview = useMemo(() => (profileImage ? URL.createObjectURL(profileImage) : null), [profileImage]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  return (
    <div className="space-y-3">
      <Avatar aria-hidden className="w-16 h-16 mx-auto">
        {preview && <AvatarImage src={preview} alt="" />}
        <AvatarFallback className={`bg-gradient-to-br ${avatarColor(profileColor)} text-white font-bold text-lg border-0`}>
          {getProfileInitials(firstName, lastName, email)}
        </AvatarFallback>
      </Avatar>

      <div className="space-y-2">
        {canUpload && (
          <label className={action} style={actionStyle}>
            <input
              ref={upload}
              type="file"
              accept="image/*"
              aria-disabled={isPreparing} // switched off, it would lose the focus
              onClick={(event) => isPreparing && event.preventDefault()}
              className="sr-only"
              onChange={(event) => {
                onImageChange(event.target.files?.[0] ?? null);
                event.target.value = "";
              }}
            />
            <Upload className="w-4 h-4 mr-2" aria-hidden />
            {isPreparing ? "Getting it ready…" : profileImage ? "Change Photo" : "Upload Photo"}
          </label>
        )}
        {profileImage && (
          <button
            type="button"
            onClick={() => {
              onImageChange(null);
              goTo(upload.current);
            }}
            className={action}
            style={{ ...actionStyle, color: "var(--negative)" }}
          >
            <X className="w-4 h-4 mr-2" aria-hidden />
            Remove Photo
          </button>
        )}
        <button type="button" onClick={() => setShowColors(!showColors)} aria-expanded={showColors} className={action} style={actionStyle}>
          {showColors ? "Hide Colors" : "Choose Color"}
        </button>
      </div>

      {showColors && <ProfileColorPicker selectedColor={profileColor} onColorChange={onColorChange} />}
    </div>
  );
}
