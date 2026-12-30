import { useId, type ComponentProps } from "react";
import { cn } from "./cn";

export type TextFieldProps = ComponentProps<"input"> & {
  label: string;
  hint?: string;
  error?: string;
};

/** A text input with a visible label, an optional hint and an optional error. */
export function TextField({ label, hint, error, id, className, ...props }: TextFieldProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const messageId = `${inputId}-message`;
  const message = error ?? hint;

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={inputId} className="font-medium">
        {label}
      </label>
      <input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={message ? messageId : undefined}
        className={cn(
          "h-9 rounded-md border bg-bg px-3 text-text placeholder:text-text-muted",
          error ? "border-danger" : "border-control-border",
        )}
        {...props}
      />
      {message && (
        <p id={messageId} className={cn("text-xs", error ? "text-danger-text" : "text-text-muted")}>
          {message}
        </p>
      )}
    </div>
  );
}
