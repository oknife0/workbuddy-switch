import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { asError } from "@/lib/api";
import { confirmPayment } from "@/lib/store-api";
import { formatPickupCode, formatYuan } from "@/lib/store-format";
import type { Order } from "@/lib/store-types";

export function ConfirmPaymentDialog({
  order,
  open,
  onOpenChange,
  onConfirmed,
}: {
  order: Order | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirmed: (order: Order) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState<Order | null>(null);

  const handleConfirm = async () => {
    if (!order) return;
    setBusy(true);
    try {
      const updated = await confirmPayment(order.id);
      setIssued(updated);
      toast.success("已确认到账并发码");
      onConfirmed(updated);
    } catch (e) {
      toast.error(asError(e));
    } finally {
      setBusy(false);
    }
  };

  if (!order) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>确认到账并发码</DialogTitle>
          <DialogDescription>
            请核对买家已转账金额，确认后系统会发放兑换码。
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border bg-muted/40 p-4 text-sm">
          <div className="flex items-center justify-between py-1">
            <span className="text-muted-foreground">套餐</span>
            <span>{order.packageName}</span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-muted-foreground">取货码</span>
            <span className="font-mono font-semibold">{formatPickupCode(order.pickupCode)}</span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-muted-foreground">应付金额</span>
            <span className="font-semibold tabular-nums">{formatYuan(order.amountCents)}</span>
          </div>
        </div>

        {issued?.redeemCode ? (
          <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-4">
            <div className="text-xs text-emerald-700 dark:text-emerald-400">已发放兑换码</div>
            <div className="mt-1 break-all font-mono text-lg font-semibold tracking-widest">
              {issued.redeemCode}
            </div>
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            取消
          </Button>
          <Button onClick={handleConfirm} disabled={busy || Boolean(issued)}>
            {busy ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : null}
            确认到账并发码
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
