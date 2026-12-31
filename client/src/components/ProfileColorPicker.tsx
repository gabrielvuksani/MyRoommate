import { Check } from "lucide-react";
import { avatarColors } from "@/lib/avatars";

interface ProfileColorPickerProps {
  selectedColor: string | null;
  onColorChange: (color: string) => void;
  /** For when it takes the place of the button that was pressed. */
  autoFocus?: boolean;
}

export function ProfileColorPicker({ selectedColor, onColorChange, autoFocus = false }: ProfileColorPickerProps) {
  const start = selectedColor && selectedColor in avatarColors ? selectedColor : Object.keys(avatarColors)[0];
  return (
    <div role="group" aria-label="Avatar color" className="grid grid-cols-4 gap-2 justify-items-center">
      {Object.entries(avatarColors).map(([name, gradient]) => (
        <button
          key={name}
          type="button"
          autoFocus={autoFocus && name === start}
          onClick={() => onColorChange(name)}
          aria-label={name}
          aria-pressed={selectedColor === name}
          className={`w-11 h-11 rounded-full bg-gradient-to-br ${gradient} flex items-center justify-center`}
        >
          {selectedColor === name && <Check size={18} className="text-white" aria-hidden />}
        </button>
      ))}
    </div>
  );
}
