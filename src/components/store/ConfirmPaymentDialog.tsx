import { useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatCents } from "@/lib/store-format";
import type { StoreOrder } from "@/lib/store-types";

export function ConfirmPaymentDialog({
  open,
  onOpenChange,
  order,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: StoreOrder | null;
  onConfirm: (order: StoreOrder) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);

  async function handleConfirm() {
    if (!order) return;
    setBusy(true);
    try {
      await onConfirm(order);
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>确认到账</DialogTitle>
          <DialogDescription>确认买家已按应付金额转账且备注了取货码，系统将自动占用一条兑换码发码。</DialogDescription>
        </DialogHeader>

        {order ? (
          <div className="space-y-2 rounded-lg border px-4 py-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">取货码</span>
              <span className="font-mono font-semibold tracking-[0.08em]">{order.pickup_code}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">套餐</span>
              <span>{order.package_name}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">应付金额</span>
              <span className="text-lg font-semibold">{formatCents(order.payable_amount_cents)}</span>
            </div>
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button disabled={busy || !order} onClick={() => void handleConfirm()}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
            确认到账并发码
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
