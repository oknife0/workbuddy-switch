/**
 * 半自动发卡功能的类型定义与状态枚举。
 *
 * 金额一律用「分」(cents) 存储，展示时用 store-format.ts 转成「元」。
 * 状态枚举与 db/cloud-schema.sql 中 orders.status 保持一致。
 */

/** 订单状态枚举。 */
export type OrderStatus =
  | "pending_payment" // 待支付
  | "code_issued"     // 已发码
  | "redeemed"        // 已兑换
  | "cancelled"       // 已取消
  | "expired"         // 已超时
  | "refunded"        // 已退款
  | "exception";      // 异常

/** 套餐。 */
export type Package = {
  id: string;
  name: string;
  description: string;
  /** 套餐价（分）。 */
  priceCents: number;
  /** 包含的账号数量。 */
  accountCount: number;
  active: boolean;
};

/** 订单。 */
export type Order = {
  id: string;
  /** 8 位取货码，无 0/O/1/I。 */
  pickupCode: string;
  packageId: string;
  /** 下单时的套餐名快照。 */
  packageName: string;
  /** 套餐价（分）。 */
  priceCents: number;
  /** 尾数（分），0.01~1.00 元，用于金额锁单去重。 */
  surchargeCents: number;
  /** 应付金额（分）= 套餐价 + 尾数。 */
  amountCents: number;
  status: OrderStatus;
  /** 发码后的 16 位兑换码。 */
  redeemCode?: string;
  /** 创建时间（毫秒时间戳）。 */
  createdAt: number;
  paidAt?: number;
  issuedAt?: number;
  redeemedAt?: number;
  /** 锁单过期时间（毫秒时间戳），10 分钟未付款自动释放金额。 */
  expiredAt: number;
  note?: string;
};

/** 收款码配置。 */
export type SellerConfig = {
  payeeName: string;
  /** 收款码图片 URL（本地 mock 可为空）。 */
  qrImageUrl: string;
  /** 转账备注模板，{pickupCode} 会被替换为真实取货码。 */
  remarkTemplate: string;
};

/** 订单列表查询条件。 */
export type OrderQuery = {
  status?: OrderStatus | "all";
  keyword?: string;
};

/** 订单状态展示信息。 */
export type OrderStatusMeta = {
  label: string;
  /** 映射到 @/components/ui/badge 的 variant。 */
  tone: "default" | "secondary" | "destructive" | "outline" | "success" | "warning";
};
