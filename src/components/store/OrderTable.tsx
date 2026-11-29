import { Check, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCents } from "@/lib/store-format";
import type { StoreOrder } from "@/lib/store-types";
import { OrderStatusBadge } from "./OrderStatusBadge";

function formatTime(iso: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${d.getMonth() + 1}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function OrderTable({
  orders,
  loading,
  onConfirm,
  onRefresh,
}: {
  orders: StoreOrder[];
  loading: boolean;
  onConfirm: (order: StoreOrder) => void;
  onRefresh: () => void;
}) {
  return (
    <div className="rounded-xl border bg-card">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div className="text-sm font-medium">订单列表</div>
        <Button variant="ghost" size="sm" onClick={onRefresh}>
          <RefreshCw className="size-4" />
          刷新
        </Button>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>下单时间</TableHead>
            <TableHead>取货码</TableHead>
            <TableHead>套餐</TableHead>
            <TableHead>应付金额</TableHead>
            <TableHead>状态</TableHead>
            <TableHead>兑换码</TableHead>
            <TableHead className="text-right">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading && orders.length === 0 ? (
            Array.from({ length: 3 }).map((_, i) => (
              <TableRow key={i}>
                <TableCell colSpan={7}>
                  <Skeleton className="h-6 w-full" />
                </TableCell>
              </TableRow>
            ))
          ) : orders.length === 0 ? (
            <TableRow>
              <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                暂无订单
              </TableCell>
            </TableRow>
          ) : (
            orders.map((order) => (
              <TableRow key={order.id}>
                <TableCell className="text-muted-foreground">{formatTime(order.created_at)}</TableCell>
                <TableCell>
                  <span className="font-mono text-sm font-semibold tracking-[0.08em]">
                    {order.pickup_code}
                  </span>
                </TableCell>
                <TableCell>{order.package_name}</TableCell>
                <TableCell className="font-semibold">
                  {formatCents(order.payable_amount_cents)}
                </TableCell>
                <TableCell>
                  <OrderStatusBadge status={order.status} />
                </TableCell>
                <TableCell>
                  {order.redeem_code ? (
                    <span className="font-mono text-xs text-muted-foreground">{order.redeem_code}</span>
                  ) : (
                    <span className="text-muted-foreground/50">-</span>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  {order.status === "pending_payment" ? (
                    <Button size="sm" onClick={() => onConfirm(order)}>
                      <Check className="size-4" />
                      确认到账
                    </Button>
                  ) : (
                    <span className="text-xs text-muted-foreground">—</span>
                  )}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
