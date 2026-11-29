/**
 * 半自动发卡数据访问层（本地内存 mock 实现）。
 *
 * 函数签名与未来云 API 对齐（对应 db/cloud-rpc.sql）：
 *   createOrder        -> create_order
 *   confirmPayment     -> confirm_payment
 *   markRedeemed       -> mark_redeemed
 *   cancelOrder        -> cancel_order
 *   expireStaleOrders  -> expire_stale
 *
 * TODO(接入云服务时替换为 SDK 调用)：当前实现用内存数组 + Set 模拟数据与
 * 金额锁单。真实上线时把这些函数改为调用云服务 SDK（或 PostgreSQL RPC），
 * 金额并发锁由 db/cloud-schema.sql 中的部分唯一索引兜底。
 */

import type { Order, OrderQuery, Package, SellerConfig } from "./store-types";
import {
  MAX_SURCHARGE_CENTS,
  PAYMENT_WINDOW_MS,
  generatePickupCode,
  generateStockCode,
  normalizePickupCode,
} from "./store-format";

/** 套餐（mock 数据；真实数据来自云端 packages 表）。 */
const PACKAGES: Package[] = [
  {
    id: "pkg-trial",
    name: "体验套餐",
    description: "1 个 WorkBuddy 账号，适合尝鲜",
    priceCents: 990,
    accountCount: 1,
    active: true,
  },
  {
    id: "pkg-std",
    name: "标准套餐",
    description: "3 个 WorkBuddy 账号，性价比之选",
    priceCents: 2690,
    accountCount: 3,
    active: true,
  },
  {
    id: "pkg-pro",
    name: "进阶套餐",
    description: "5 个 WorkBuddy 账号，重度用户首选",
    priceCents: 4290,
    accountCount: 5,
    active: true,
  },
];

const DEFAULT_SELLER_CONFIG: SellerConfig = {
  payeeName: "示例卖家",
  qrImageUrl: "",
  remarkTemplate: "取货码 {pickupCode}",
};

/** 已占用金额集合：pending / code_issued / redeemed 订单的金额。 */
const occupiedAmountCents = new Set<number>();

let orders: Order[] = [];
let sellerConfig: SellerConfig = { ...DEFAULT_SELLER_CONFIG };
let orderSeq = 0;

function nextOrderId(): string {
  orderSeq += 1;
  return `ord-${Date.now().toString(36)}-${orderSeq}`;
}

/** 生成不与现有订单冲突的唯一取货码。 */
function uniquePickupCode(): string {
  for (let i = 0; i < 100; i++) {
    const code = generatePickupCode(8);
    if (!orders.some((o) => o.pickupCode === code)) return code;
  }
  return generatePickupCode(8);
}

/** 生成一条 mock 种子订单（金额同步写入占用集合）。 */
function makeSeedOrder(
  id: string,
  pickupCode: string,
  packageId: string,
  surchargeCents: number,
  status: Order["status"],
  extra: Partial<Order> = {},
): Order {
  const pkg = PACKAGES.find((p) => p.id === packageId) ?? PACKAGES[0];
  const now = Date.now();
  const order: Order = {
    id,
    pickupCode,
    packageId: pkg.id,
    packageName: pkg.name,
    priceCents: pkg.priceCents,
    surchargeCents,
    amountCents: pkg.priceCents + surchargeCents,
    status,
    createdAt: now,
    expiredAt: now + PAYMENT_WINDOW_MS,
    ...extra,
  };
  return order;
}

/** 播种几条演示订单，便于订单管理页与筛选直接可用。 */
function seedDemoData(): void {
  const pending = makeSeedOrder("ord-demo-pending", "ABCD2345", "pkg-trial", 1, "pending_payment");
  const issued = makeSeedOrder("ord-demo-issued", "EFGH6789", "pkg-std", 2, "code_issued", {
    redeemCode: "WBXX23456789JKLM",
    paidAt: Date.now() - 60_000,
    issuedAt: Date.now() - 60_000,
  });
  const redeemed = makeSeedOrder("ord-demo-redeemed", "JKLM9RST", "pkg-pro", 3, "redeemed", {
    redeemCode: "WBYY87654321NPQR",
    paidAt: Date.now() - 120_000,
    issuedAt: Date.now() - 120_000,
    redeemedAt: Date.now() - 90_000,
  });
  orders = [redeemed, issued, pending];
  for (const order of orders) occupiedAmountCents.add(order.amountCents);
}

seedDemoData();

/** 列出在售套餐。 */
export async function listPackages(): Promise<Package[]> {
  // TODO(接入云服务时替换为 SDK 调用)：改为读取云端 packages 表。
  return PACKAGES.filter((p) => p.active);
}

/** 列出订单（先做一次超时清理）。 */
export async function listOrders(query: OrderQuery = {}): Promise<Order[]> {
  await expireStaleOrders();
  let list = [...orders];
  const status = query.status ?? "all";
  if (status !== "all") list = list.filter((o) => o.status === status);

  const keyword = query.keyword?.trim();
  if (keyword) {
    const kw = keyword.toUpperCase();
    list = list.filter(
      (o) =>
        o.pickupCode.includes(kw) ||
        o.packageName.toUpperCase().includes(kw) ||
        (o.redeemCode ?? "").includes(kw),
    );
  }
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

/** 按 id 查订单。 */
export async function getOrderById(orderId: string): Promise<Order | null> {
  return orders.find((o) => o.id === orderId) ?? null;
}

/** 买家免登录：凭取货码查订单（云端只暴露状态 + 已发码后的兑换码）。 */
export async function getOrderByPickupCode(pickupCode: string): Promise<Order | null> {
  const normalized = normalizePickupCode(pickupCode);
  return orders.find((o) => o.pickupCode === normalized) ?? null;
}

/** 生成订单：金额锁单 + 生成唯一取货码。 */
export async function createOrder(packageId: string): Promise<Order> {
  const pkg = PACKAGES.find((p) => p.id === packageId && p.active);
  if (!pkg) throw new Error("套餐不存在或已下架");

  const surchargeCents = nextSurchargeCents(pkg.priceCents);
  if (surchargeCents === null) throw new Error("当前金额档位已满，请稍后再试");

  const now = Date.now();
  const order: Order = {
    id: nextOrderId(),
    pickupCode: uniquePickupCode(),
    packageId: pkg.id,
    packageName: pkg.name,
    priceCents: pkg.priceCents,
    surchargeCents,
    amountCents: pkg.priceCents + surchargeCents,
    status: "pending_payment",
    createdAt: now,
    expiredAt: now + PAYMENT_WINDOW_MS,
  };
  orders.unshift(order);
  occupiedAmountCents.add(order.amountCents);
  return order;
}

/** 找出套餐价下第一个未被占用的尾数（0.01~1.00 元），全占用则返回 null。 */
function nextSurchargeCents(priceCents: number): number | null {
  for (let cents = 1; cents <= MAX_SURCHARGE_CENTS; cents++) {
    if (!occupiedAmountCents.has(priceCents + cents)) return cents;
  }
  return null;
}

/** 确认到账并发码：pending_payment -> code_issued。 */
export async function confirmPayment(orderId: string): Promise<Order> {
  await expireStaleOrders();
  const order = orders.find((o) => o.id === orderId);
  if (!order) throw new Error("订单不存在");
  if (order.status === "expired") throw new Error("订单已超时，金额已解锁，请重新下单");
  if (order.status !== "pending_payment") throw new Error("该订单当前状态不可确认到账");

  const redeemCode = takeStockCode(order.packageId);
  order.status = "code_issued";
  order.redeemCode = redeemCode;
  order.paidAt = Date.now();
  order.issuedAt = Date.now();
  return order;
}

/** 从库存池取一枚未兑换的兑换码；mock 版每次新生成一枚。 */
function takeStockCode(_packageId: string): string {
  // TODO(接入云服务时替换为 SDK 调用)：真实实现从 stock_codes 表取未兑换码并标记。
  return generateStockCode(16);
}

/** 标记已兑换：code_issued -> redeemed。 */
export async function markRedeemed(orderId: string): Promise<Order> {
  const order = orders.find((o) => o.id === orderId);
  if (!order) throw new Error("订单不存在");
  if (order.status !== "code_issued") throw new Error("该订单尚未发码，无法标记兑换");
  order.status = "redeemed";
  order.redeemedAt = Date.now();
  return order;
}

/** 取消订单（释放金额）：pending_payment -> cancelled。 */
export async function cancelOrder(orderId: string): Promise<Order> {
  const order = orders.find((o) => o.id === orderId);
  if (!order) throw new Error("订单不存在");
  if (order.status !== "pending_payment") throw new Error("该订单当前状态不可取消");
  order.status = "cancelled";
  occupiedAmountCents.delete(order.amountCents);
  return order;
}

/** 把超过 10 分钟未付款的订单标记为已超时并释放金额，返回过期数量。 */
export async function expireStaleOrders(): Promise<number> {
  const now = Date.now();
  let count = 0;
  for (const order of orders) {
    if (order.status === "pending_payment" && order.expiredAt <= now) {
      order.status = "expired";
      occupiedAmountCents.delete(order.amountCents);
      count += 1;
    }
  }
  return count;
}

/** 读取收款码配置。 */
export async function getSellerConfig(): Promise<SellerConfig> {
  return { ...sellerConfig };
}

/** 保存收款码配置（mock 仅更新内存）。 */
export async function saveSellerConfig(config: SellerConfig): Promise<SellerConfig> {
  sellerConfig = { ...config };
  return { ...sellerConfig };
}
