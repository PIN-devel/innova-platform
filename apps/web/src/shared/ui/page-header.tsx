import type { ReactNode } from "react";

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid min-w-0 gap-2">
          {eyebrow && <p className="type-meta uppercase text-primary">{eyebrow}</p>}
          <h1 className="type-page-title">{title}</h1>
          {description && <p className="type-body text-muted-foreground">{description}</p>}
        </div>
        {actions}
      </div>
    </header>
  );
}
