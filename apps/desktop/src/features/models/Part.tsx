import type { ReactNode } from "react";
import { cn } from "../../components/ui";

/** One part of the details of a model. */
export function Part({ title, text, wide, children }: { title: string; text?: string; wide?: boolean; children: ReactNode }) {
  return (
    <section className={cn("flex min-w-0 flex-col gap-1.5", wide && "lg:col-span-2")}>
      <h4 className="font-medium">{title}</h4>
      {text && <p className="text-xs text-text-muted">{text}</p>}
      {children}
    </section>
  );
}
