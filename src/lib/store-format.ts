/**
 * 半自动发卡的格式化与生成工具：金额「分 ↔ 元」转换、取货码格式化与生成。
 */

/** 取货码字符集：无 0/O/1/I，避免视觉混淆。 */
export const PICKUP_CODE_CHARSET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** 兑换码（库存码）字符集，沿用无歧义字符集。 */
const STOCK_CODE_CHARSET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** 金额锁单允许的最大尾数（分），即 +1.00 元。 */
export const MAX_SURCHARGE_CENTS = 100;

/** 支付锁单窗口（毫秒）：10 分钟。 */
export const PAYMENT_WINDOW_MS = 10 * 60 * 1000;

/** 生成 n 位随机取货码（唯一性由调用方保证）。 */
export function generatePickupCode(length = 8): string {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += PICKUP_CODE_CHARSET[Math.floor(Math.random() * PICKUP_CODE_CHARSET.length)];
  }
  return out;
}

/** 生成 16 位兑换码（库存码，mock 草稿用）。 */
export function generateStockCode(length = 16): string {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += STOCK_CODE_CHARSET[Math.floor(Math.random() * STOCK_CODE_CHARSET.length)];
  }
  return out;
}

/** 分 → 元字符串（保留两位小数）。 */
export function centsToYuan(cents: number): string {
  return (cents / 100).toFixed(2);
}

/** 分 → 带符号金额文案，例如 ¥10.01。 */
export function formatYuan(cents: number): string {
  return `¥${centsToYuan(cents)}`;
}

/** 把用户输入的元字符串解析为分；非法输入返回 null。 */
export function parseYuanToCents(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const yuan = Number(trimmed);
  if (!Number.isFinite(yuan)) return null;
  return Math.round(yuan * 100);
}

/** 取货码规范化：去空格/分隔符、转大写。 */
export function normalizePickupCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** 把取货码规整为 4-4 分组大写展示（内部逻辑用不带分隔符的 8 位）。 */
export function formatPickupCode(raw: string): string {
  const clean = normalizePickupCode(raw);
  const head = clean.slice(0, 4);
  const tail = clean.slice(4);
  return tail ? `${head}-${tail}` : head;
}

/** 格式化毫秒时间戳为本地时间字符串。 */
export function formatDateTime(ms?: number): string {
  if (!ms) return "—";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
