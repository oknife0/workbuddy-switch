import { useCallback, useEffect, useRef, useState } from "react";

import { cloudConfigured, cloudConfigError } from "./cloud";
import {
  cancelOrder as apiCancelOrder,
  confirmPayment as apiConfirmPayment,
  expireStale,
  getOrderByPickup,
  listSellerOrders,
} from "./store-api";
import type { StoreOrder } from "./store-types";

const POLL_INTERVAL_MS = 5000;

function asMessage(error: unknown): string {
  return error instanceof Error ? error.message : "请求失败";
}

/**
 * 卖家订单列表：挂载即拉取，之后每 5 秒轮询；操作成功后立即刷新。
 * 每次刷新前先 expireStale()，保证超时订单被及时释放金额并反映为已超时。
 */
export function useStoreOrders() {
  const [orders, setOrders] = useState<StoreOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    if (!cloudConfigured()) {
      setError(cloudConfigError());
      setLoading(false);
      return;
    }
    try {
      await expireStale();
      const list = await listSellerOrders();
      if (!mounted.current) return;
      setOrders(list);
      setError(null);
    } catch (cause) {
      if (!mounted.current) return;
      setError(asMessage(cause));
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_INTERVAL_MS);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
    };
  }, [refresh]);

  const confirm = useCallback(
    async (pickupCode: string): Promise<StoreOrder> => {
      const updated = await apiConfirmPayment(pickupCode);
      void refresh();
      return updated;
    },
    [refresh],
  );

  const cancel = useCallback(
    async (pickupCode: string): Promise<StoreOrder> => {
      const updated = await apiCancelOrder(pickupCode);
      void refresh();
      return updated;
    },
    [refresh],
  );

  return { orders, loading, error, refresh, confirm, cancel };
}

/**
 * 买家订单查询：凭取货码每 5 秒轮询一次，用于等待「待支付 → 已发码」状态变化。
 * initial 可传入下单时返回的首个订单快照，避免首帧空白。
 */
export function useOrderLookup(pickupCode: string, initial?: StoreOrder | null) {
  const [order, setOrder] = useState<StoreOrder | null>(initial ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    if (!pickupCode) return;
    if (!cloudConfigured()) {
      setError(cloudConfigError());
      return;
    }
    try {
      const latest = await getOrderByPickup(pickupCode);
      if (!mounted.current) return;
      setOrder(latest);
      setError(null);
    } catch (cause) {
      if (!mounted.current) return;
      setError(asMessage(cause));
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [pickupCode]);

  useEffect(() => {
    mounted.current = true;
    setOrder(initial ?? null);
    setLoading(true);
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_INTERVAL_MS);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
    };
  }, [refresh, initial]);

  return { order, loading, error, refresh };
}
