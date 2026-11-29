import { Badge } from "@/components/ui/badge";
import type { OrderStatus, OrderStatusMeta } from "@/lib/store-types";

const STATUS_META: Record<OrderStatus, OrderStatusMeta> = {
  pending_payment: { label: "待支付", tone: "warning" },
  code_issued: { label: "已发码", tone: "success" },
  redeemed: { label: "已兑换", tone: "secondary" },
  cancelled: { label: "已取消", tone: "outline" },
  expired: { label: "已超时", tone: "destructive" },
  refunded: { label: "已退款", tone: "outline" },
  exception: { label: "异常", tone: "destructive" },
};

/** 状态 → 展示信息（label + Badge tone）。 */
export function orderStatusMeta(status: OrderStatus): OrderStatusMeta {
  return STATUS_META[status] ?? { label: status, tone: "outline" };
}

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const meta = orderStatusMeta(status);
  return <Badge variant={meta.tone}>{meta.label}</Badge>;
}
