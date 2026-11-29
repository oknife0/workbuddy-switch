import { useCallback, useState } from "react";
import { CheckCircle2, Copy, Loader2, QrCode, Timer } from "lucide-react";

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
import type { SellerPublicConfig, StoreOrder } from "@/lib/store-types";
import { useOrderLookup } from "@/lib/use-store-orders";
import { OrderStatusBadge } from "./OrderStatusBadge";

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const el = document.createElement("textarea");
    el.value = text;
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    document.execCommand("copy");
    document.body.removeChild(el);
  }
}

export function PayQrDialog({
  open,
  onOpenChange,
  order,
  sellerConfig,
  onRedeem,
  onCancel,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: StoreOrder;
  sellerConfig: SellerPublicConfig;
  onRedeem: (order: StoreOrder) => Promise<void>;
  onCancel: (order: StoreOrder) => Promise<void>;
}) {
  const { order: current, refresh } = useOrderLookup(order.pickup_code, order);
  const [redeeming, setRedeeming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [copied, setCopied] = useState<"pickup" | "redeem" | null>(null);

  const status = current?.status ?? order.status;
  const redeemCode = current?.redeem_code ?? null;

  const handleCopy = useCallback(async (kind: "pickup" | "redeem", value: string) => {
    await copyText(value);
    setCopied(kind);
    window.setTimeout(() => setCopied(null), 1500);
  }, []);

  const handleRedeem = useCallback(async () => {
    if (!current || !current.redeem_code) return;
    setRedeeming(true);
    try {
      await onRedeem(current);
      await refresh();
    } finally {
      setRedeeming(false);
    }
  }, [current, onRedeem, refresh]);

  const handleCancel = useCallback(async () => {
    if (!current) return;
    setCancelling(true);
    try {
      await onCancel(current);
      await refresh();
    } finally {
      setCancelling(false);
    }
  }, [current, onCancel, refresh]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>付款信息</DialogTitle>
          <DialogDescription className="flex items-center gap-2">
            当前状态：<OrderStatusBadge status={status} />
          </DialogDescription>
        </DialogHeader>

        {status === "pending_payment" && (
          <div className="space-y-4">
            <div className="rounded-xl border bg-muted/30 px-4 py-5 text-center">
              <div className="text-sm text-muted-foreground">请向卖家转账</div>
              <div className="mt-1 text-4xl font-bold tracking-tight">
                {formatCents(order.payable_amount_cents)}
              </div>
              <div className="mt-2 text-sm text-destructive">备注务必填写取货码，否则无法对账</div>
            </div>

            {sellerConfig.alipay_qr_url ? (
              <div className="mx-auto w-fit rounded-lg border p-2">
                <img
                  src={sellerConfig.alipay_qr_url}
                  alt="支付宝收款码"
                  className="size-48 object-contain"
                />
              </div>
            ) : (
              <div className="flex items-center justify-center gap-2 rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
                <QrCode className="size-4" />
                卖家尚未配置收款码图片
              </div>
            )}

            <div className="flex items-center gap-2 rounded-lg border px-3 py-2">
              <span className="text-sm text-muted-foreground">取货码</span>
              <span className="font-mono text-base font-semibold tracking-[0.12em]">
                {order.pickup_code}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto"
                onClick={() => void handleCopy("pickup", order.pickup_code)}
              >
                {copied === "pickup" ? <CheckCircle2 className="size-4 text-emerald-600" /> : <Copy className="size-4" />}
                {copied === "pickup" ? "已复制" : "复制"}
              </Button>
            </div>

            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Timer className="size-3.5" />
              付款后由卖家确认到账，本窗口会自动刷新
            </div>
          </div>
        )}

        {status === "code_issued" && (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-4 py-4 text-center">
              <div className="text-sm text-emerald-700 dark:text-emerald-400">卖家已确认到账</div>
              <div className="mt-1 text-lg font-semibold">请复制兑换码并导入账号</div>
            </div>

            <div className="flex items-center gap-2 rounded-lg border px-3 py-2">
              <span className="text-sm text-muted-foreground">兑换码</span>
              <span className="font-mono text-base font-semibold tracking-[0.1em]">
                {redeemCode ?? ""}
              </span>
              {redeemCode ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto"
                  onClick={() => void handleCopy("redeem", redeemCode)}
                >
                  {copied === "redeem" ? <CheckCircle2 className="size-4 text-emerald-600" /> : <Copy className="size-4" />}
                  {copied === "redeem" ? "已复制" : "复制"}
                </Button>
              ) : null}
            </div>
          </div>
        )}

        {status === "redeemed" && (
          <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 px-4 py-5 text-center text-sm text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="mx-auto mb-2 size-8" />
            兑换成功，账号已导入本机
          </div>
        )}

        {status === "cancelled" && (
          <div className="rounded-lg border px-4 py-4 text-center text-sm text-muted-foreground">
            订单已取消，金额已释放
          </div>
        )}

        {status === "expired" && (
          <div className="rounded-lg border px-4 py-4 text-center text-sm text-muted-foreground">
            订单已超时未付款，请重新下单
          </div>
        )}

        {status === "exception" && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-4 text-center text-sm text-destructive">
            订单异常（可能库存不足），请联系卖家处理
          </div>
        )}

        <DialogFooter>
          {status === "pending_payment" && (
            <Button variant="outline" disabled={cancelling} onClick={() => void handleCancel()}>
              {cancelling ? <Loader2 className="size-4 animate-spin" /> : null}
              取消订单
            </Button>
          )}
          {status === "code_issued" ? (
            <Button disabled={redeeming || !redeemCode} onClick={() => void handleRedeem()}>
              {redeeming ? <Loader2 className="size-4 animate-spin" /> : null}
              一键兑换并导入
            </Button>
          ) : (
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              关闭
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
