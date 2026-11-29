import { ShoppingBag } from "lucide-react";

import { Button } from "@/components/ui/button";
import { formatCents } from "@/lib/store-format";
import type { Package } from "@/lib/store-types";

export function PackageCard({
  pkg,
  busy,
  onBuy,
}: {
  pkg: Package;
  busy: boolean;
  onBuy: (pkg: Package) => void;
}) {
  return (
    <div className="flex flex-col rounded-xl border bg-card p-4">
      <div className="mb-1 flex items-center gap-2">
        <ShoppingBag className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate text-sm font-medium">{pkg.name}</span>
      </div>
      <div className="mb-3 text-2xl font-semibold tracking-tight">
        {formatCents(pkg.price_cents)}
      </div>
      {pkg.description ? (
        <p className="mb-4 min-h-9 text-xs leading-5 text-muted-foreground">{pkg.description}</p>
      ) : (
        <div className="mb-4 min-h-9" />
      )}
      <Button className="mt-auto w-full" disabled={busy} onClick={() => onBuy(pkg)}>
        立即购买
      </Button>
    </div>
  );
}
