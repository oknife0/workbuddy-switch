-- =============================================================================
-- workbuddy-switch 半自动发卡 · 云端 RPC 函数（PostgreSQL / PL/pgSQL 草稿）
--
-- 与前端 src/lib/store-api.ts 的函数签名一一对应：
--   createOrder       -> create_order
--   confirmPayment    -> confirm_payment
--   markRedeemed      -> mark_redeemed
--   cancelOrder       -> cancel_order
--   expireStaleOrders -> expire_stale
--
-- 说明：所有业务错误统一 RAISE EXCEPTION 抛出，前端捕获 message 展示。
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 创建订单：金额锁单 + 生成唯一取货码
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION create_order(
  p_package_id uuid,
  p_expires_in_seconds integer DEFAULT 600
) RETURNS SETOF orders
LANGUAGE plpgsql
AS $$
DECLARE
  v_pkg packages%ROWTYPE;
  v_pickup_code char(8);
  v_surcharge integer := 1;
  v_amount integer;
  v_order orders%ROWTYPE;
BEGIN
  SELECT * INTO v_pkg FROM packages WHERE id = p_package_id AND active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION '套餐不存在或已下架';
  END IF;

  -- 金额锁单：尾数从 1 分递增到 100 分，撞唯一约束则 +0.01 继续。
  -- 取货码在每次重试循环内重新生成，避免携带已冲突的取货码反复撞
  -- orders_pickup_code_uniq 唯一索引（并发下 INSERT 的 unique_violation
  -- 可能来自金额部分唯一索引，也可能来自取货码唯一索引）。
  WHILE v_surcharge <= 100 LOOP
    -- 生成 8 位取货码（字符集 23456789ABCDEFGHJKLMNPQRSTUVWXYZ，无 0/O/1/I）。
    LOOP
      v_pickup_code := '';
      FOR i IN 1..8 LOOP
        v_pickup_code := v_pickup_code ||
          substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', (floor(random() * 32)::int) + 1, 1);
      END LOOP;
      EXIT WHEN NOT EXISTS (SELECT 1 FROM orders WHERE pickup_code = v_pickup_code);
    END LOOP;

    v_amount := v_pkg.price_cents + v_surcharge;
    BEGIN
      INSERT INTO orders (
        pickup_code, package_id, package_name, price_cents, surcharge_cents,
        amount_cents, status, expired_at
      ) VALUES (
        v_pickup_code, v_pkg.id, v_pkg.name, v_pkg.price_cents, v_surcharge,
        v_amount, 'pending_payment', now() + (p_expires_in_seconds || ' seconds')::interval
      )
      RETURNING * INTO v_order;
      RETURN NEXT v_order;
      RETURN;
    EXCEPTION
      WHEN unique_violation THEN
        -- 金额或取货码撞唯一索引；下一次循环会重新生成取货码并把尾数 +0.01。
        v_surcharge := v_surcharge + 1;
    END;
  END LOOP;

  RAISE EXCEPTION '当前金额档位已满，请稍后再试';
END;
$$;

-- ---------------------------------------------------------------------------
-- 确认到账并发码：pending_payment -> code_issued
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION confirm_payment(p_order_id uuid) RETURNS SETOF orders
LANGUAGE plpgsql
AS $$
DECLARE
  v_order orders%ROWTYPE;
  v_stock stock_codes%ROWTYPE;
BEGIN
  SELECT * INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '订单不存在';
  END IF;
  IF v_order.status = 'expired'
     OR (v_order.status = 'pending_payment' AND v_order.expired_at <= now()) THEN
    RAISE EXCEPTION '订单已超时，金额已解锁，请重新下单';
  END IF;
  IF v_order.status <> 'pending_payment' THEN
    RAISE EXCEPTION '该订单当前状态不可确认到账';
  END IF;

  -- 从库存取一枚未兑换的兑换码（SKIP LOCKED 避免并发抢同一枚）
  SELECT * INTO v_stock FROM stock_codes
    WHERE package_id = v_order.package_id AND redeemed = false
    ORDER BY created_at
    LIMIT 1
    FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN
    RAISE EXCEPTION '库存兑换码不足，无法发码';
  END IF;

  UPDATE stock_codes
     SET redeemed = true, order_id = v_order.id, redeemed_at = now()
   WHERE id = v_stock.id;

  UPDATE orders
     SET status = 'code_issued',
         redeem_code = v_stock.code,
         paid_at = now(),
         issued_at = now()
   WHERE id = v_order.id
   RETURNING * INTO v_order;

  RETURN NEXT v_order;
  RETURN;
END;
$$;

-- ---------------------------------------------------------------------------
-- 标记已兑换：code_issued -> redeemed
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION mark_redeemed(p_order_id uuid) RETURNS SETOF orders
LANGUAGE plpgsql
AS $$
DECLARE
  v_order orders%ROWTYPE;
BEGIN
  SELECT * INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '订单不存在';
  END IF;
  IF v_order.status <> 'code_issued' THEN
    RAISE EXCEPTION '该订单尚未发码，无法标记兑换';
  END IF;

  UPDATE orders
     SET status = 'redeemed', redeemed_at = now()
   WHERE id = v_order.id
   RETURNING * INTO v_order;

  RETURN NEXT v_order;
  RETURN;
END;
$$;

-- ---------------------------------------------------------------------------
-- 取消订单（释放金额）：pending_payment -> cancelled
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cancel_order(p_order_id uuid) RETURNS SETOF orders
LANGUAGE plpgsql
AS $$
DECLARE
  v_order orders%ROWTYPE;
BEGIN
  SELECT * INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION '订单不存在';
  END IF;
  IF v_order.status <> 'pending_payment' THEN
    RAISE EXCEPTION '该订单当前状态不可取消';
  END IF;

  UPDATE orders SET status = 'cancelled' WHERE id = v_order.id RETURNING * INTO v_order;
  RETURN NEXT v_order;
  RETURN;
END;
$$;

-- ---------------------------------------------------------------------------
-- 超时清理：10 分钟未付款自动过期并释放金额，返回过期数量
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION expire_stale() RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE orders
     SET status = 'expired'
   WHERE status = 'pending_payment' AND expired_at <= now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- 买家免登录查询（SECURITY DEFINER，只暴露必要字段）
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION lookup_order_by_pickup_code(p_pickup_code char(8))
RETURNS TABLE (
  pickup_code  char(8),
  package_name text,
  amount_cents integer,
  status       text,
  redeem_code  text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
STABLE
AS $$
  SELECT pickup_code, package_name, amount_cents, status,
         CASE WHEN status = 'code_issued' THEN redeem_code ELSE NULL END
    FROM orders
   WHERE pickup_code = p_pickup_code;
$$;
