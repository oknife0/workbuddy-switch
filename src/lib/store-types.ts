/**
 * 发卡（购买与兑换）模块的类型定义。
 *
 * 与 cloud/schema.sql 的列一一对应，金额统一使用「分」(cents)。
 */

export type OrderStatus =
  | "pending_payment"
  | "code_issued"
  | "redeemed"
  | "cancelled"
  | "expired"
  | "refunded"
  | "exception";

export type Package = {
  id: number;
  name: string;
  description: string | null;
  price_cents: number;
  sort_order: number;
  enabled: boolean;
  created_at: string;
};

export type SellerPublicConfig = {
  alipay_qr_url: string | null;
  order_ttl_minutes: number;
};

export type StoreOrder = {
  id: number;
  pickup_code: string;
  package_id: number | null;
  package_name: string;
  package_price_cents: number;
  payable_amount_cents: number;
  amount_offset_cents: number;
  status: OrderStatus;
  redeem_code: string | null;
  buyer_note: string | null;
  expires_at: string | null;
  paid_at: string | null;
  issued_at: string | null;
  redeemed_at: string | null;
  created_at: string;
  updated_at: string;
};

/** 后端 RPC 的统一返回形状。 */
export type StoreRpcResult<T = StoreOrder> = {
  ok: boolean;
  error?: string;
  order?: T;
  orders?: T[];
  count?: number;
};
