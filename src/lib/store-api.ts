import { cloudConfigError, cloudConfigured, cloudErrorMessage, getCloud } from "./cloud";
import type { Package, SellerPublicConfig, StoreOrder, StoreRpcResult } from "./store-types";

/**
 * 发卡（购买与兑换）数据层：统一封装 cloud.database 的 from / rpc 调用。
 * 所有跨端操作（下单 / 查询 / 确认到账 / 兑换回写）都走云端 RPC，
 * 保证金额锁单与发码是数据库侧原子执行。
 *
 * 说明：SDK 未传入 Database 泛型时行类型为 any（运行时行为不变），
 * 这里把 database 模块声明为 any，避免与 PostgREST 泛型签名耦合。
 */

type DbLike = {
  rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
  from: (table: string) => any;
};

function requireDb(): DbLike {
  if (!cloudConfigured()) {
    throw new Error(cloudConfigError() ?? "云端未配置");
  }
  return getCloud().database as unknown as DbLike;
}

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await requireDb().rpc(fn, args);
  if (error) throw new Error(cloudErrorMessage(error));
  return data as T;
}

function unwrapRpcOrder(result: StoreRpcResult<StoreOrder>): StoreOrder {
  if (!result?.ok || !result.order) {
    throw new Error(result?.error ?? "操作失败");
  }
  return result.order;
}

/** 读取启用中的套餐列表（按 sort_order, id 排序）。 */
export async function listPackages(): Promise<Package[]> {
  const { data, error } = await requireDb()
    .from("packages")
    .select("id, name, description, price_cents, sort_order, enabled")
    .eq("enabled", true)
    .order("sort_order", { ascending: true })
    .order("id", { ascending: true });

  if (error) throw new Error(cloudErrorMessage(error));
  return (Array.isArray(data) ? data : []) as Package[];
}

/** 读取卖家公开配置（收款码 + 订单 TTL）。 */
export async function getSellerPublicConfig(): Promise<SellerPublicConfig> {
  return rpc<SellerPublicConfig>("get_seller_public_config");
}

/** 买家下单：返回带取货码与应付金额的待支付订单。 */
export async function createOrder(packageId: number): Promise<StoreOrder> {
  const result = await rpc<StoreRpcResult<StoreOrder>>("create_order", {
    p_package_id: packageId,
  });
  return unwrapRpcOrder(result);
}

/** 买家凭取货码查询订单（code_issued 时才会带出兑换码）。 */
export async function getOrderByPickup(pickupCode: string): Promise<StoreOrder> {
  const result = await rpc<StoreRpcResult<StoreOrder>>("get_order_by_pickup", {
    p_pickup_code: pickupCode,
  });
  return unwrapRpcOrder(result);
}

/** 卖家订单列表（需登录 + 卖家权限）。 */
export async function listSellerOrders(): Promise<StoreOrder[]> {
  const result = await rpc<StoreRpcResult<StoreOrder> & { orders?: StoreOrder[] }>(
    "list_seller_orders",
  );
  if (!result?.ok) throw new Error(result?.error ?? "拉取订单失败");
  return result.orders ?? [];
}

/** 卖家确认到账：占用库存兑换码并置为已发码。 */
export async function confirmPayment(pickupCode: string): Promise<StoreOrder> {
  const result = await rpc<StoreRpcResult<StoreOrder>>("confirm_payment", {
    p_pickup_code: pickupCode,
  });
  return unwrapRpcOrder(result);
}

/** 买家兑换成功后回写状态：code_issued → redeemed。 */
export async function markRedeemed(pickupCode: string): Promise<StoreOrder> {
  const result = await rpc<StoreRpcResult<StoreOrder>>("mark_redeemed", {
    p_pickup_code: pickupCode,
  });
  return unwrapRpcOrder(result);
}

/** 买家取消待支付订单（释放金额）。 */
export async function cancelOrder(pickupCode: string): Promise<StoreOrder> {
  const result = await rpc<StoreRpcResult<StoreOrder>>("cancel_order", {
    p_pickup_code: pickupCode,
  });
  return unwrapRpcOrder(result);
}

/** 清理超时订单，返回被置为 expired 的数量。 */
export async function expireStale(): Promise<number> {
  const result = await rpc<{ ok: boolean; count?: number; error?: string }>("expire_stale");
  if (!result?.ok) throw new Error(result?.error ?? "清理超时订单失败");
  return result.count ?? 0;
}
