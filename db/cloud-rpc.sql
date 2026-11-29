-- =============================================================================
-- workbuddy-switch 半自动发卡 · 云端 RPC（PostgreSQL 函数）
--
-- 使用方式：与 schema.sql 相同，逐条执行（mode = "migrate"）。必须先执行 schema.sql。
--
-- 并发安全要点：
--  * create_order 通过 orders 的 partial unique index（payable_amount_cents）实现
--    「锁单位」：从套餐价 +1 分起向上找未被占用的金额，插入冲突（unique_violation）
--    自动跳到下一个金额，多个客户同时下单也不会拿到相同金额。
--  * 10 分钟未付款：create_order / 查询 / 列表前都会调用 expire_stale_orders()，
--    把过期 pending_payment 置为 expired，释放其占用的金额。
--  * confirm_payment 用 SELECT ... FOR UPDATE SKIP LOCKED 原子占用库存兑换码。
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 内部工具（不开放给客户端调用）
-- ---------------------------------------------------------------------------

-- 生成 8 位大写 Crockford 取货码（23456789ABCDEFGHJKLMNPQRSTUVWXYZ，共 32 字符，
-- 无 0/O/1/I）。
CREATE OR REPLACE FUNCTION public.generate_pickup_code()
RETURNS text
LANGUAGE sql
VOLATILE
AS $$
  SELECT string_agg(
           substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ',
                  (1 + floor(random() * 32)::int)::int, 1),
           '')
  FROM generate_series(1, 8)
$$;

REVOKE EXECUTE ON FUNCTION public.generate_pickup_code() FROM PUBLIC;

-- 订单行 → JSON。include_redeem = true 时才带出兑换码（买家查询/发码时可见）。
CREATE OR REPLACE FUNCTION public.order_to_json(o public.orders, include_redeem boolean DEFAULT false)
RETURNS json
LANGUAGE sql
STABLE
AS $$
  SELECT json_build_object(
    'id', o.id,
    'pickup_code', o.pickup_code,
    'package_id', o.package_id,
    'package_name', o.package_name,
    'package_price_cents', o.package_price_cents,
    'payable_amount_cents', o.payable_amount_cents,
    'amount_offset_cents', o.amount_offset_cents,
    'status', o.status,
    'redeem_code', CASE WHEN include_redeem THEN o.redeem_code ELSE NULL END,
    'buyer_note', o.buyer_note,
    'expires_at', o.expires_at,
    'paid_at', o.paid_at,
    'issued_at', o.issued_at,
    'redeemed_at', o.redeemed_at,
    'created_at', o.created_at,
    'updated_at', o.updated_at
  )
$$;

REVOKE EXECUTE ON FUNCTION public.order_to_json(public.orders, boolean) FROM PUBLIC;

-- 把超过 TTL 的 pending_payment 订单置为 expired（释放其占用金额）。无返回值。
CREATE OR REPLACE FUNCTION public.expire_stale_orders()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
AS $$
  UPDATE public.orders
     SET status = 'expired', updated_at = now()
   WHERE status = 'pending_payment'
     AND expires_at < now()
$$;

REVOKE EXECUTE ON FUNCTION public.expire_stale_orders() FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 卖家公开配置（买家页读取收款码与 TTL）
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_seller_public_config()
RETURNS json
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT json_build_object(
    'alipay_qr_url', (SELECT alipay_qr_url FROM public.seller_config WHERE id = 1),
    'order_ttl_minutes', (SELECT COALESCE(order_ttl_minutes, 10) FROM public.seller_config WHERE id = 1)
  )
$$;

GRANT EXECUTE ON FUNCTION public.get_seller_public_config() TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 买家下单：生成取货码 + 占用一个「套餐价 +0.01..+1.00」的应付金额。
-- 返回 { ok, order? | error }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_order(p_package_id bigint, p_buyer_note text DEFAULT NULL)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_price   integer;
  v_pkg_name text;
  v_ttl     integer;
  v_offset  integer;
  v_amount  integer;
  v_pickup  text;
  v_order   public.orders;
BEGIN
  -- 1) 先释放超时未付款订单占用的金额。
  SELECT COALESCE(order_ttl_minutes, 10) INTO v_ttl FROM public.seller_config WHERE id = 1;
  PERFORM public.expire_stale_orders();

  -- 2) 读取套餐（必须启用）。
  SELECT price_cents, name INTO v_price, v_pkg_name
    FROM public.packages
   WHERE id = p_package_id AND enabled = true;
  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'error', '套餐不存在或已下架');
  END IF;

  -- 3) 生成唯一取货码。
  LOOP
    v_pickup := public.generate_pickup_code();
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.orders WHERE pickup_code = v_pickup);
  END LOOP;

  -- 4) 金额锁单：从 +1 分到 +100 分（0.01 ~ 1.00 元）逐个尝试插入。
  --    唯一索引 orders_amount_active_unique 保证并发下金额不重复；冲突则换下一个。
  FOR v_offset IN 1..100 LOOP
    v_amount := v_price + v_offset;
    BEGIN
      INSERT INTO public.orders (
        pickup_code, package_id, package_name, package_price_cents,
        payable_amount_cents, amount_offset_cents, status, buyer_note, expires_at
      ) VALUES (
        v_pickup, p_package_id, v_pkg_name, v_price,
        v_amount, v_offset, 'pending_payment', p_buyer_note,
        now() + make_interval(mins => v_ttl)
      )
      RETURNING * INTO v_order;

      RETURN json_build_object('ok', true, 'order', public.order_to_json(v_order, false));
    EXCEPTION WHEN unique_violation THEN
      NULL; -- 该金额已被占用（含并发占用），尝试下一个金额
    END;
  END LOOP;

  RETURN json_build_object('ok', false, 'error', '当前金额已全部占用，请稍后再试');
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_order(bigint, text) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 买家凭取货码查询订单；仅 code_issued 状态带出兑换码。
-- 返回 { ok, order? | error }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_order_by_pickup(p_pickup_code text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_order public.orders;
  v_norm  text;
BEGIN
  v_norm := upper(regexp_replace(coalesce(p_pickup_code, ''), '[^a-zA-Z0-9]', '', 'g'));
  IF length(v_norm) < 8 THEN
    RETURN json_build_object('ok', false, 'error', '取货码格式不正确');
  END IF;

  PERFORM public.expire_stale_orders();

  SELECT * INTO v_order FROM public.orders WHERE pickup_code = v_norm;
  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'error', '订单不存在，请检查取货码');
  END IF;

  RETURN json_build_object(
    'ok', true,
    'order', public.order_to_json(v_order, v_order.status = 'code_issued')
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_order_by_pickup(text) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 卖家订单列表（需登录且具备卖家权限）。返回 { ok, orders[] | error }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_seller_orders()
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_uid     text;
  v_any     boolean;
  v_sellers text[];
  v_result  json;
BEGIN
  v_uid := auth.uid()::text;
  IF v_uid IS NULL THEN
    RETURN json_build_object('ok', false, 'error', '请先登录卖家账号');
  END IF;

  SELECT any_authenticated_can_sell, seller_uids INTO v_any, v_sellers
    FROM public.seller_config WHERE id = 1;
  IF NOT FOUND THEN
    v_any := true;
    v_sellers := '{}'::text[];
  END IF;
  IF v_any IS DISTINCT FROM true AND NOT (v_uid = ANY(COALESCE(v_sellers, '{}'::text[]))) THEN
    RETURN json_build_object('ok', false, 'error', '无卖家权限');
  END IF;

  PERFORM public.expire_stale_orders();

  SELECT json_agg(sub.x) INTO v_result
  FROM (
    SELECT public.order_to_json(o, true) AS x
      FROM public.orders o
     ORDER BY o.created_at DESC
     LIMIT 200
  ) sub;

  RETURN json_build_object('ok', true, 'orders', COALESCE(v_result, '[]'::json));
END;
$$;

GRANT EXECUTE ON FUNCTION public.list_seller_orders() TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 卖家确认到账：原子占用库存兑换码并把订单置为 code_issued。
-- 返回 { ok, order? | error }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.confirm_payment(p_pickup_code text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_order       public.orders;
  v_stock_id    bigint;
  v_redeem_code text;
  v_any         boolean;
  v_sellers     text[];
  v_uid         text;
  v_norm        text;
BEGIN
  v_uid := auth.uid()::text;
  IF v_uid IS NULL THEN
    RETURN json_build_object('ok', false, 'error', '请先登录卖家账号');
  END IF;

  SELECT any_authenticated_can_sell, seller_uids INTO v_any, v_sellers
    FROM public.seller_config WHERE id = 1;
  IF NOT FOUND THEN
    v_any := true;
    v_sellers := '{}'::text[];
  END IF;
  IF v_any IS DISTINCT FROM true AND NOT (v_uid = ANY(COALESCE(v_sellers, '{}'::text[]))) THEN
    RETURN json_build_object('ok', false, 'error', '无卖家权限');
  END IF;

  v_norm := upper(regexp_replace(coalesce(p_pickup_code, ''), '[^a-zA-Z0-9]', '', 'g'));

  PERFORM public.expire_stale_orders();

  SELECT * INTO v_order FROM public.orders WHERE pickup_code = v_norm FOR UPDATE;
  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'error', '订单不存在');
  END IF;
  IF v_order.status <> 'pending_payment' THEN
    RETURN json_build_object('ok', false, 'error', '订单当前状态不可确认到账');
  END IF;

  -- 原子占用下一个未发放兑换码。
  SELECT id, code INTO v_stock_id, v_redeem_code
    FROM public.stock_codes
   WHERE status = 'unissued'
   ORDER BY id
   FOR UPDATE SKIP LOCKED
   LIMIT 1;
  IF NOT FOUND THEN
    UPDATE public.orders SET status = 'exception', updated_at = now() WHERE id = v_order.id;
    RETURN json_build_object('ok', false, 'error', '库存兑换码不足，订单已标记为异常');
  END IF;

  UPDATE public.stock_codes
     SET status = 'issued', order_id = v_order.id, issued_at = now()
   WHERE id = v_stock_id;

  UPDATE public.orders
     SET status = 'code_issued',
         redeem_code = v_redeem_code,
         paid_at = now(),
         issued_at = now(),
         updated_at = now()
   WHERE id = v_order.id
   RETURNING * INTO v_order;

  RETURN json_build_object('ok', true, 'order', public.order_to_json(v_order, true));
END;
$$;

GRANT EXECUTE ON FUNCTION public.confirm_payment(text) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 买家兑换后回写：code_issued → redeemed。凭取货码调用（兑换码已随查询下发）。
-- 返回 { ok, order? | error }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mark_redeemed(p_pickup_code text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_order public.orders;
  v_norm  text;
BEGIN
  v_norm := upper(regexp_replace(coalesce(p_pickup_code, ''), '[^a-zA-Z0-9]', '', 'g'));

  SELECT * INTO v_order FROM public.orders WHERE pickup_code = v_norm;
  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'error', '订单不存在');
  END IF;
  IF v_order.status <> 'code_issued' THEN
    RETURN json_build_object('ok', false, 'error', '订单尚未发码，无法兑换');
  END IF;

  UPDATE public.orders
     SET status = 'redeemed', redeemed_at = now(), updated_at = now()
   WHERE id = v_order.id
   RETURNING * INTO v_order;

  RETURN json_build_object('ok', true, 'order', public.order_to_json(v_order, true));
END;
$$;

GRANT EXECUTE ON FUNCTION public.mark_redeemed(text) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 买家取消待支付订单（释放金额）。返回 { ok, order? | error }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_order(p_pickup_code text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_order public.orders;
  v_norm  text;
BEGIN
  v_norm := upper(regexp_replace(coalesce(p_pickup_code, ''), '[^a-zA-Z0-9]', '', 'g'));

  SELECT * INTO v_order FROM public.orders WHERE pickup_code = v_norm;
  IF NOT FOUND THEN
    RETURN json_build_object('ok', false, 'error', '订单不存在');
  END IF;
  IF v_order.status <> 'pending_payment' THEN
    RETURN json_build_object('ok', false, 'error', '仅待支付订单可取消');
  END IF;

  UPDATE public.orders
     SET status = 'cancelled', updated_at = now()
   WHERE id = v_order.id
   RETURNING * INTO v_order;

  RETURN json_build_object('ok', true, 'order', public.order_to_json(v_order, false));
END;
$$;

GRANT EXECUTE ON FUNCTION public.cancel_order(text) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 手动清理超时订单（轮询钩子也会调用）。返回 { ok, count }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.expire_stale()
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_count integer;
BEGIN
  UPDATE public.orders
     SET status = 'expired', updated_at = now()
   WHERE status = 'pending_payment' AND expires_at < now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN json_build_object('ok', true, 'count', v_count);
END;
$$;

GRANT EXECUTE ON FUNCTION public.expire_stale() TO anon, authenticated;
