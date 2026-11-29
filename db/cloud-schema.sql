-- =============================================================================
-- workbuddy-switch 半自动发卡 · 云端数据库结构（PostgreSQL 草稿）
--
-- 说明：
--   1. 本文件为纯 SQL 草稿，接入云数据库时执行，不在客户端本地运行。
--   2. 金额一律以「分」(cents) 存储，展示时由前端 store-format.ts 转成「元」。
--   3. 金额锁单的并发安全由 orders 上的「部分唯一索引」兜底，
--      create_order 捕获 unique_violation 后把尾数 +0.01 重试。
-- =============================================================================

-- 可选：使用 pgcrypto 生成 uuid 主键
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ---------------------------------------------------------------------------
-- 套餐表
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS packages (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text        NOT NULL,
  description    text        NOT NULL DEFAULT '',
  price_cents    integer     NOT NULL CHECK (price_cents >= 0),
  account_count  integer     NOT NULL DEFAULT 1 CHECK (account_count > 0),
  active         boolean     NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- 订单表（金额锁单核心）
--
-- status 取值（与前端 store-types.ts 的 OrderStatus 一致）：
--   pending_payment 待支付 / code_issued 已发码 / redeemed 已兑换
--   cancelled 已取消 / expired 已超时 / refunded 已退款 / exception 异常
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orders (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pickup_code     char(8)     NOT NULL,               -- 8 位取货码，无 0/O/1/I
  package_id      uuid        NOT NULL REFERENCES packages(id),
  package_name    text        NOT NULL,               -- 下单时快照，防套餐改名影响历史订单
  price_cents     integer     NOT NULL CHECK (price_cents >= 0),       -- 套餐价
  surcharge_cents integer     NOT NULL CHECK (surcharge_cents BETWEEN 1 AND 100), -- 尾数 0.01~1.00
  amount_cents    integer     NOT NULL CHECK (amount_cents >= 0),      -- 应付 = 套餐价 + 尾数
  status          text        NOT NULL DEFAULT 'pending_payment',
  redeem_code     text,                                 -- 发码后写入的 16 位兑换码
  created_at      timestamptz NOT NULL DEFAULT now(),
  paid_at         timestamptz,
  issued_at       timestamptz,
  redeemed_at     timestamptz,
  expired_at      timestamptz NOT NULL,                 -- 锁单过期时间（默认 now()+10min）
  note            text,
  CONSTRAINT orders_status_check CHECK (
    status IN ('pending_payment','code_issued','redeemed','cancelled','expired','refunded','exception')
  )
);

-- 取货码唯一
CREATE UNIQUE INDEX IF NOT EXISTS orders_pickup_code_uniq ON orders (pickup_code);

-- 金额锁单：同一时刻「有效订单」之间金额必须唯一。
-- 有效订单 = 待支付 / 已发码 / 已兑换；取消、超时、退款后金额被释放。
-- 并发安全由该部分唯一索引兜底：两笔订单抢同一金额时，后提交者撞唯一约束，
-- create_order 捕获 unique_violation 后把尾数 +0.01 继续。
CREATE UNIQUE INDEX IF NOT EXISTS orders_amount_active_uniq
  ON orders (amount_cents)
  WHERE status IN ('pending_payment','code_issued','redeemed');

CREATE INDEX IF NOT EXISTS orders_status_created_idx ON orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_package_id_idx ON orders (package_id);

-- ---------------------------------------------------------------------------
-- 库存兑换码池（16 位兑换码，确认到账后从这里取码）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_codes (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        char(16)    NOT NULL,
  package_id  uuid        NOT NULL REFERENCES packages(id),
  redeemed    boolean     NOT NULL DEFAULT false,
  order_id    uuid,                                         -- 被哪笔订单取走
  created_at  timestamptz NOT NULL DEFAULT now(),
  redeemed_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS stock_codes_code_uniq ON stock_codes (code);

-- 一个兑换码只允许被一笔订单取走（部分唯一索引 + order_id 非空）
CREATE UNIQUE INDEX IF NOT EXISTS stock_codes_order_uniq
  ON stock_codes (order_id)
  WHERE order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS stock_codes_package_available_idx
  ON stock_codes (package_id, redeemed)
  WHERE redeemed = false;

-- ---------------------------------------------------------------------------
-- 收款码配置（单例，通常只有一行 id = 1）
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS seller_config (
  id              integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  payee_name      text        NOT NULL DEFAULT '',
  qr_image_url    text        NOT NULL DEFAULT '',
  remark_template text        NOT NULL DEFAULT '取货码 {pickupCode}',
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- RLS（Row Level Security）说明：接入云服务时开启
-- ---------------------------------------------------------------------------
-- 买家免登录：匿名角色不授予任何表级权限，只授予
--   EXECUTE ON FUNCTION lookup_order_by_pickup_code(char(8))
-- 该函数使用 SECURITY DEFINER 绕过 RLS，且只返回「取货码对应订单的状态
-- 与已发码后的兑换码」，绝不暴露订单全表。
--
-- 卖家：通过认证角色拥有全部表的读写权限。
--
-- 示例：
--   ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
--   CREATE POLICY seller_all ON orders TO seller USING (true) WITH CHECK (true);
--   GRANT EXECUTE ON FUNCTION lookup_order_by_pickup_code(char(8)) TO anon;
