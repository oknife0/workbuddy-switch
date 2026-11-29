import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime, formatPickupCode, formatYuan } from "@/lib/store-format";
import type { Order } from "@/lib/store-types";
import { OrderStatusBadge } from "./OrderStatusBadge";

export function OrderTable({
  orders,
  onConfirm,
}: {
  orders: Order[];
  onConfirm: (order: Order) => void;
}) {
  if (orders.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">暂无订单</p>;
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>取货码</TableHead>
          <TableHead>套餐</TableHead>
          <TableHead>应付金额</TableHead>
          <TableHead>状态</TableHead>
          <TableHead>创建时间</TableHead>
          <TableHead className="text-right">操作 / 兑换码</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {orders.map((order) => (
          <TableRow key={order.id}>
            <TableCell className="font-mono">{formatPickupCode(order.pickupCode)}</TableCell>
            <TableCell>{order.packageName}</TableCell>
            <TableCell className="tabular-nums">{formatYuan(order.amountCents)}</TableCell>
            <TableCell>
              <OrderStatusBadge status={order.status} />
            </TableCell>
            <TableCell>{formatDateTime(order.createdAt)}</TableCell>
            <TableCell className="text-right">
              {order.status === "pending_payment" ? (
                <Button size="sm" variant="outline" onClick={() => onConfirm(order)}>
                  确认到账
                </Button>
              ) : order.redeemCode ? (
                <span className="font-mono text-xs text-muted-foreground">{order.redeemCode}</span>
              ) : null}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
