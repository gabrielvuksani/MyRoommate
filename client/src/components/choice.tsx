import { Field, inputClass } from "./field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

interface ChoiceProps {
  label: string;
  hideLabel?: boolean;
  error?: string | false;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  /** What is saved, and what people read. */
  options: [value: string, name: string][];
}

/** A labelled list to choose one thing from. */
export function Choice({ label, hideLabel, error, placeholder, value, onChange, options }: ChoiceProps) {
  return (
    <Field label={label} hideLabel={hideLabel} error={error}>
      {(field) => (
        <Select value={value} onValueChange={onChange}>
          <SelectTrigger {...field} className={inputClass}>
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent>
            {options.map(([option, name]) => <SelectItem key={option} value={option}>{name}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
    </Field>
  );
}
