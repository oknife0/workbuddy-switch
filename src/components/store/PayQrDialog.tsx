import { useEffect, useState } from "react";
import { Copy, QrCode } from "lucide-react";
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
import { getSellerConfig } from "@/lib/store-api";
import { centsToYuan, formatPickupCode } from "@/lib/store-format";
import type { Order, SellerConfig } from "@/lib/store-types";

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("已复制");
  } catch {
    toast.error("复制失败，请手动复制");
  }
}

export function PayQrDialog({
  order,
  open,
  onOpenChange,
}: {
  order: Order | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [config, setConfig] = useState<SellerConfig | null>(null);

  useEffect(() => {
    if (open) void getSellerConfig().then(setConfig);
  }, [open]);

  if (!order) return null;

  const remark = (config?.remarkTemplate ?? "取货码 {pickupCode}").replace(
    /\{pickupCode\}/g,
    order.pickupCode,
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>扫码转账</DialogTitle>
          <DialogDescription>
            请按下方金额转账，并在转账备注中填写取货码，方便卖家核对。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-4 py-2">
          <div className="flex size-40 items-center justify-center overflow-hidden rounded-xl border bg-muted">
            {config?.qrImageUrl ? (
              <img src={config.qrImageUrl} alt="收款码" className="size-full object-contain" />
            ) : (
              <div className="flex flex-col items-center gap-1 text-muted-foreground">
                <QrCode className="size-10" />
                <span className="text-xs">收款码未配置</span>
              </div>
            )}
          </div>

          <div className="text-center">
            <div className="text-xs text-muted-foreground">转账金额</div>
            <div className="mt-1 text-3xl font-bold tabular-nums tracking-tight">
              ¥{centsToYuan(order.amountCents)}
            </div>
          </div>

          <div className="w-full rounded-lg border bg-muted/40 p-3">
            <div className="text-xs text-muted-foreground">转账备注（必填）</div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <span className="min-w-0 break-all font-mono text-sm font-semibold">{remark}</span>
              <Button variant="ghost" size="sm" className="shrink-0" onClick={() => void copyText(remark)}>
                <Copy className="size-3.5" />
                复制
              </Button>
            </div>
            <div className="mt-3 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs text-muted-foreground">取货码</div>
                <span className="font-mono text-lg font-semibold tracking-widest">
                  {formatPickupCode(order.pickupCode)}
                </span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="shrink-0"
                onClick={() => void copyText(order.pickupCode)}
              >
                <Copy className="size-3.5" />
                复制
              </Button>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            付款后请等待卖家确认到账；确认后你会收到 16 位兑换码，在本页下方「兑换码」处导入账号。
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            我已完成转账
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
