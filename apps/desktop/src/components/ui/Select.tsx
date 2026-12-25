import type { ReactNode } from "react";
import { cn } from "./cn";

/** A native select with a visible label. `options` gives the text of each value. */
export function Select<T extends string>({
  label,
  value,
  onChange,
  options,
  children,
  compact,
  className,
  disabled,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options?: Partial<Record<T, string>>;
  children?: ReactNode;
  /** A small select for a side pane. */
  compact?: boolean;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <label className={cn("flex min-w-0 flex-col", compact ? "gap-0.5 text-xs" : "gap-1.5", className)}>
      <span className={compact ? "text-text-muted" : "font-medium"}>{label}</span>
      <select
        className={cn("min-w-0 rounded-md border border-border bg-surface px-2 text-text", compact ? "h-7" : "h-9")}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as T)}
      >
        {options &&
          Object.entries(options).map(([key, text]) => (
            <option key={key} value={key}>
              {text as string}
            </option>
          ))}
        {children}
      </select>
    </label>
  );
}
