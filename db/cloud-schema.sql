-- =============================================================================
-- workbuddy-switch 半自动发卡（个人支付宝收款）· 云端数据库 Schema
--
-- 使用方式：在 WorkBuddy 云服务控制台（或通过 workbuddy_cloudservice_db_exec_sql
-- 工具，mode = "migrate"）逐条执行本文件中的语句。每条语句必须单独执行一次
-- （exec_sql 一次只接受一条语句）。执行顺序自上而下即可。
--
-- 说明：
--  * 金额单位统一为「分」(cents)。
--  * 应付金额 = 套餐价 + 0.01..1.00 元（即 +1..+100 分），由 orders 的
--    payable_amount_cents 唯一部分索引保证「同一时刻金额不重复」。
--  * 取货码 = 8 位大写 Crockford（23456789ABCDEFGHJKLMNPQRSTUVWXYZ），UNIQUE。
--  * 10 分钟未付款订单由 create_order / expire_stale 自动置为 expired 释放金额。
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 套餐目录（买家可见，只读；由运营者通过 SQL 维护）
-- ---------------------------------------------------------------------------
CREATE TABLE packages (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  price_cents INTEGER NOT NULL CHECK (price_cents > 0),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  enabled     BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE packages IS '发卡套餐目录（价格单位：分）';

-- ---------------------------------------------------------------------------
-- 订单表：买家免登录，凭取货码查询；兑换码由卖家确认到账后从库存占用。
-- 状态：pending_payment / code_issued / redeemed / cancelled / expired /
--       refunded / exception（英文落库，中文展示）。
-- ---------------------------------------------------------------------------
CREATE TABLE orders (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pickup_code          TEXT NOT NULL,
  package_id           BIGINT REFERENCES packages(id),
  package_name         TEXT NOT NULL,
  package_price_cents  INTEGER NOT NULL,
  payable_amount_cents INTEGER NOT NULL,
  amount_offset_cents  INTEGER NOT NULL CHECK (amount_offset_cents BETWEEN 1 AND 100),
  status               TEXT NOT NULL DEFAULT 'pending_payment'
                         CHECK (status IN ('pending_payment', 'code_issued', 'redeemed',
                                           'cancelled', 'expired', 'refunded', 'exception')),
  redeem_code          TEXT,
  buyer_note           TEXT,
  expires_at           TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '10 minutes'),
  paid_at              TIMESTAMPTZ,
  issued_at            TIMESTAMPTZ,
  redeemed_at          TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE orders IS '发卡订单（取货码 / 应付金额 / 兑换码 / 状态）';

-- 取货码全局唯一（全状态）。
ALTER TABLE orders ADD CONSTRAINT orders_pickup_code_unique UNIQUE (pickup_code);

-- 金额锁单核心：活跃订单（未释放金额的状态）内应付金额唯一。
-- cancelled / expired / refunded / exception 不参与，其金额可被后续订单复用。
CREATE UNIQUE INDEX orders_amount_active_unique ON orders (payable_amount_cents)
  WHERE status IN ('pending_payment', 'code_issued', 'redeemed');

CREATE INDEX orders_status_idx ON orders (status, created_at DESC);

-- ---------------------------------------------------------------------------
-- 库存兑换码池：运营者从发货服务导入的 16 位兑换码。unissued / issued / void。
-- 只允许通过 SECURITY DEFINER 函数访问，不开放给客户端直读。
-- ---------------------------------------------------------------------------
CREATE TABLE stock_codes (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code       TEXT NOT NULL UNIQUE,
  status     TEXT NOT NULL DEFAULT 'unissued'
               CHECK (status IN ('unissued', 'issued', 'void')),
  order_id   BIGINT,
  note       TEXT,
  issued_at  TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE stock_codes IS '库存兑换码池（unissued / issued / void）';

-- ---------------------------------------------------------------------------
-- 卖家配置：单行表（id 恒为 1）。买家仅通过 RPC 读取收款码与 TTL。
-- ---------------------------------------------------------------------------
CREATE TABLE seller_config (
  id                         SMALLINT PRIMARY KEY DEFAULT 1
                               CHECK (id = 1),
  alipay_qr_url              TEXT,
  seller_uids                TEXT[] NOT NULL DEFAULT '{}',
  any_authenticated_can_sell BOOLEAN NOT NULL DEFAULT true,
  order_ttl_minutes          INTEGER NOT NULL DEFAULT 10 CHECK (order_ttl_minutes > 0),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE seller_config IS '卖家收款码 / 授权卖家 uid / 订单 TTL 配置（单行）';

-- ---------------------------------------------------------------------------
-- RLS：套餐目录公开只读；其余表均为 server-only（经 SECURITY DEFINER 函数访问）
-- ---------------------------------------------------------------------------
ALTER TABLE packages ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON TABLE public.packages TO anon, authenticated;

DROP POLICY IF EXISTS packages_read ON packages;
CREATE POLICY packages_read ON packages
  FOR SELECT TO anon, authenticated
  USING (true);

-- orders / stock_codes / seller_config 不开客户端权限与策略：
-- 只能由 exec_sql 或 SECURITY DEFINER 函数访问，保证金额锁单与发码逻辑原子执行。

-- =============================================================================
-- 初始数据示例（由运营者按实际业务填写后执行，mode = "write"）：
--
-- INSERT INTO packages (name, description, price_cents, sort_order) VALUES
--   ('月卡体验', '含 5 个账号，付款后自动发码', 990, 1);
--
-- INSERT INTO seller_config (id, alipay_qr_url, any_authenticated_can_sell, order_ttl_minutes)
--   VALUES (1, 'https://your.host/alipay-qr.png', true, 10);
--
-- INSERT INTO stock_codes (code) VALUES ('WBXX-XXXX-XXXX-XX01');
-- =============================================================================
