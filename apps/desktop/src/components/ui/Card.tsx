import type { ComponentProps, ReactNode } from "react";
import { cn } from "./cn";

export type CardProps = Omit<ComponentProps<"section">, "title"> & {
  title?: ReactNode;
  description?: ReactNode;
};

export function Card({ title, description, className, children, ...props }: CardProps) {
  return (
    <section className={cn("rounded-lg border border-border bg-surface p-5", className)} {...props}>
      {title && <h2 className="text-base font-semibold">{title}</h2>}
      {description && <p className="mt-1 text-text-muted">{description}</p>}
      {children && <div className={cn(Boolean(title || description) && "mt-4")}>{children}</div>}
    </section>
  );
}
