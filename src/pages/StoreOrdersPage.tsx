import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { listOrders } from "@/lib/store-api";
import type { Order, OrderStatus } from "@/lib/store-types";
import { ConfirmPaymentDialog } from "@/components/store/ConfirmPaymentDialog";
import { OrderTable } from "@/components/store/OrderTable";

const STATUS_OPTIONS: { value: OrderStatus | "all"; label: string }[] = [
  { value: "all", label: "全部状态" },
  { value: "pending_payment", label: "待支付" },
  { value: "code_issued", label: "已发码" },
  { value: "redeemed", label: "已兑换" },
  { value: "cancelled", label: "已取消" },
  { value: "expired", label: "已超时" },
  { value: "refunded", label: "已退款" },
  { value: "exception", label: "异常" },
];

export default function StoreOrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [status, setStatus] = useState<OrderStatus | "all">("all");
  const [keyword, setKeyword] = useState("");
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState<Order | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setOrders(await listOrders({ status, keyword: keyword.trim() || undefined }));
    } catch (e) {
      // 本地 mock 不会失败；保留错误通道以对齐云 API。
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [status, keyword]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onConfirmed = useCallback(() => {
    setConfirming(null);
    void refresh();
  }, [refresh]);

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8">
      <header className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-lg font-medium tracking-tight">订单管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            卖家视角：核对到账后手动发码，超 10 分钟未付款的订单会自动解锁金额。
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw className="size-3.5" />
          刷新
        </Button>
      </header>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select value={status} onValueChange={(v) => setStatus(v as OrderStatus | "all")}>
          <SelectTrigger className="w-32" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          placeholder="搜索取货码 / 套餐 / 兑换码"
          className="max-w-xs"
          spellCheck={false}
        />
      </div>

      <section className="rounded-xl border bg-card p-4">
        <OrderTable orders={orders} onConfirm={setConfirming} />
      </section>

      <ConfirmPaymentDialog
        order={confirming}
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null);
        }}
        onConfirmed={onConfirmed}
      />
    </div>
  );
}
