import { Check } from "lucide-react";

import { cn } from "@/lib/utils";
import { formatYuan } from "@/lib/store-format";
import type { Package } from "@/lib/store-types";

export function PackageCard({
  pkg,
  selected,
  onSelect,
}: {
  pkg: Package;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(pkg.id)}
      aria-pressed={selected}
      className={cn(
        "relative flex w-full flex-col gap-2 rounded-xl border p-4 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
        selected
          ? "border-primary bg-primary/5 ring-1 ring-primary/30"
          : "border-border bg-card hover:bg-accent/50",
      )}
    >
      {selected ? (
        <span className="absolute right-3 top-3 flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Check className="size-3.5" />
        </span>
      ) : null}
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium">{pkg.name}</span>
        <span className="text-sm font-semibold tabular-nums">{formatYuan(pkg.priceCents)}</span>
      </div>
      <p className="text-xs text-muted-foreground">{pkg.description}</p>
      <p className="text-xs text-muted-foreground">含 {pkg.accountCount} 个账号</p>
    </button>
  );
}
