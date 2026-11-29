import type { OrderStatus } from "./store-types";

/** 分 → 人民币字符串，例如 1234 → "¥12.34"。 */
export function formatCents(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.round(cents) : 0;
  const sign = safe < 0 ? "-" : "";
  const abs = Math.abs(safe);
  const yuan = Math.floor(abs / 100);
  const fen = abs % 100;
  return `${sign}¥${yuan}.${fen.toString().padStart(2, "0")}`;
}

const STATUS_LABELS: Record<OrderStatus, string> = {
  pending_payment: "待支付",
  code_issued: "已发码",
  redeemed: "已兑换",
  cancelled: "已取消",
  expired: "已超时",
  refunded: "已退款",
  exception: "异常",
};

/** 订单状态英文 → 中文展示。 */
export function formatOrderStatus(status: OrderStatus): string {
  return STATUS_LABELS[status] ?? status;
}

type BadgeTone = "default" | "secondary" | "success" | "warning" | "destructive" | "outline";

const STATUS_TONES: Record<OrderStatus, BadgeTone> = {
  pending_payment: "warning",
  code_issued: "success",
  redeemed: "default",
  cancelled: "secondary",
  expired: "secondary",
  refunded: "outline",
  exception: "destructive",
};

export function orderStatusTone(status: OrderStatus): BadgeTone {
  return STATUS_TONES[status] ?? "secondary";
}

/** 该状态是否仍占用应付金额（决定唯一索引是否继续锁定该金额）。 */
export function statusHoldsAmount(status: OrderStatus): boolean {
  return status === "pending_payment" || status === "code_issued" || status === "redeemed";
}

/** 归一化用户输入的取货码：去分隔符 + 转大写。 */
export function normalizePickupCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}
