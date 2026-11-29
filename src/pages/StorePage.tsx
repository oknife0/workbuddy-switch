import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  Search,
  ShoppingBag,
  ShoppingCart,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { asError, isWebui, redeemAccounts, verifyRedeemCode } from "@/lib/api";
import { createOrder, getOrderByPickupCode, listPackages } from "@/lib/store-api";
import { formatPickupCode, formatYuan } from "@/lib/store-format";
import type { Order, Package } from "@/lib/store-types";
import { OrderStatusBadge } from "@/components/store/OrderStatusBadge";
import { PackageCard } from "@/components/store/PackageCard";
import { PayQrDialog } from "@/components/store/PayQrDialog";

/** 商城地址：可用 VITE_SHOP_URL 覆盖，未配置时只展示兑换区。 */
const SHOP_URL = (import.meta.env.VITE_SHOP_URL as string | undefined)?.trim() || "";

type RedeemResult = {
  total: number;
  imported: number;
  skipped: number;
  overwritten: number;
  accounts: { email: string; nickname: string; uid: string }[];
};

/** 兑换码输入框自动分组：WBXX-XXXX-XXXX-XXXX-XX */
function formatCode(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 18);
  const head = clean.slice(0, 4);
  const rest = clean.slice(4);
  const groups = rest.match(/.{1,4}/g) ?? [];
  return [head, ...groups].filter(Boolean).join("-");
}

const digitCount = (code: string) => code.replace(/[^A-Z0-9]/g, "").length;

/** 取货码输入框自动分组：ABCD-2345（8 位大写，无 0/O/1/I）。 */
function formatPickupInput(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  const head = clean.slice(0, 4);
  const tail = clean.slice(4);
  return tail ? `${head}-${tail}` : head;
}

export default function StorePage() {
  const navigate = useNavigate();

  // —— 兑换区状态（保留原有逻辑）——
  const [code, setCode] = useState("");
  const [server, setServer] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [checking, setChecking] = useState(false);
  const [redeeming, setRedeeming] = useState(false);
  const [hint, setHint] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [result, setResult] = useState<RedeemResult | null>(null);

  // —— 下单区状态 ——
  const [packages, setPackages] = useState<Package[]>([]);
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [payOrder, setPayOrder] = useState<Order | null>(null);

  // —— 凭取货码查订单状态（买家免登录自助查询）——
  const [lookupCode, setLookupCode] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupResult, setLookupResult] = useState<Order | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const ready = digitCount(code) >= 16;
  const lookupReady = digitCount(lookupCode) >= 8;
  const serverArg = server.trim() || undefined;

  useEffect(() => {
    void listPackages().then((list) => {
      setPackages(list);
      setSelectedPackageId((prev) => prev ?? list[0]?.id ?? null);
    });
  }, []);

  const reset = useCallback(() => {
    setResult(null);
    setHint(null);
  }, []);

  const onVerify = async () => {
    if (!ready) return setHint({ tone: "bad", text: "兑换码应为 16 位字符" });
    setChecking(true);
    try {
      const r = await verifyRedeemCode(code, serverArg);
      if (r.status === "used") return setHint({ tone: "bad", text: "这个兑换码已经被使用过了" });
      if (r.status === "revoked") return setHint({ tone: "bad", text: "这个兑换码已作废，请联系卖家" });
      setHint({ tone: "ok", text: `可用：${r.bundleName} · 含 ${r.count} 个账号` });
    } catch (e) {
      setHint({ tone: "bad", text: asError(e) });
    } finally {
      setChecking(false);
    }
  };

  const onRedeem = async () => {
    if (!ready) return setHint({ tone: "bad", text: "兑换码应为 16 位字符" });
    setRedeeming(true);
    reset();
    try {
      const r = await redeemAccounts(code, serverArg);
      setResult(r);
      toast.success(`已导入 ${r.imported} 个账号`);
    } catch (e) {
      setHint({ tone: "bad", text: asError(e) });
    } finally {
      setRedeeming(false);
    }
  };

  const onBuy = async () => {
    if (!selectedPackageId) return;
    setCreating(true);
    try {
      const order = await createOrder(selectedPackageId);
      setPayOrder(order);
      toast.success("下单成功，请完成转账");
    } catch (e) {
      toast.error(asError(e));
    } finally {
      setCreating(false);
    }
  };

  const onLookup = async () => {
    if (!lookupReady) return setLookupError("取货码应为 8 位字符");
    setLookupLoading(true);
    setLookupResult(null);
    setLookupError(null);
    try {
      const order = await getOrderByPickupCode(lookupCode);
      if (!order) {
        setLookupError("未找到该取货码对应的订单");
      } else {
        setLookupResult(order);
      }
    } catch (e) {
      setLookupError(asError(e));
    } finally {
      setLookupLoading(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl px-6 py-8">
      <header className="mb-6">
        <h1 className="text-lg font-medium tracking-tight">购买与兑换</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          选择套餐下单，转账后凭取货码核对订单；收到 16 位兑换码后在此导入账号。
        </p>
      </header>

      {isWebui() && (
        <div className="mb-5 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm">
          网页版不支持兑换，请使用桌面客户端。
        </div>
      )}

      {/* 套餐选择 + 下单 */}
      <section className="rounded-xl border bg-card p-5">
        <div className="mb-2 flex items-center gap-2 text-sm font-medium">
          <ShoppingBag className="size-4 text-muted-foreground" />
          选择套餐
        </div>
        <div className="grid gap-2">
          {packages.map((pkg) => (
            <PackageCard
              key={pkg.id}
              pkg={pkg}
              selected={pkg.id === selectedPackageId}
              onSelect={setSelectedPackageId}
            />
          ))}
        </div>
        <Button
          className="mt-4 w-full"
          disabled={!selectedPackageId || creating}
          onClick={onBuy}
        >
          {creating ? (
            <Loader2 className="mr-1.5 size-4 animate-spin" />
          ) : (
            <ShoppingCart className="mr-1.5 size-4" />
          )}
          下单并生成取货码
        </Button>
        <p className="mt-2 text-xs text-muted-foreground">
          应付金额为套餐价加尾数（用于到账核对），10 分钟未付款会自动解锁。
        </p>
      </section>

      {/* 凭取货码查订单（买家免登录自助查询） */}
      <section className="mt-5 rounded-xl border bg-card p-5">
        <div className="mb-2 flex items-center gap-2 text-sm font-medium">
          <Search className="size-4 text-muted-foreground" />
          凭取货码查订单
        </div>
        <div className="flex gap-2">
          <Input
            value={lookupCode}
            onChange={(e) => {
              setLookupCode(formatPickupInput(e.target.value));
              setLookupResult(null);
              setLookupError(null);
            }}
            placeholder="8 位取货码，例如 ABCD-2345"
            spellCheck={false}
            autoComplete="off"
            className="font-mono tracking-[0.12em]"
          />
          <Button variant="outline" onClick={onLookup} disabled={!lookupReady || lookupLoading}>
            {lookupLoading ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : null}
            查询
          </Button>
        </div>

        {lookupError && <p className="mt-3 text-sm text-destructive">{lookupError}</p>}

        {lookupResult && (
          <div className="mt-4 rounded-lg border bg-muted/30 p-4 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">取货码</span>
              <span className="font-mono font-semibold">{formatPickupCode(lookupResult.pickupCode)}</span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-muted-foreground">订单状态</span>
              <OrderStatusBadge status={lookupResult.status} />
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-muted-foreground">套餐</span>
              <span>{lookupResult.packageName}</span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-muted-foreground">应付金额</span>
              <span className="tabular-nums">{formatYuan(lookupResult.amountCents)}</span>
            </div>

            {lookupResult.status === "code_issued" && lookupResult.redeemCode ? (
              <div className="mt-3 rounded-md border border-emerald-500/25 bg-emerald-500/5 p-3">
                <div className="text-xs text-emerald-700 dark:text-emerald-400">兑换码</div>
                <div className="mt-1 break-all font-mono text-base font-semibold tracking-widest">
                  {lookupResult.redeemCode}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">复制后到下方「兑换码」处导入账号。</p>
              </div>
            ) : (
              <p className="mt-3 text-xs text-muted-foreground">
                {lookupResult.status === "pending_payment"
                  ? "订单待支付，卖家确认到账后这里会显示兑换码。"
                  : "当前状态暂无兑换码。"}
              </p>
            )}
          </div>
        )}
      </section>

      {/* 兑换区（保留原有 redeem 逻辑，术语从「取货码」统一为「兑换码」） */}
      <section className="mt-5 rounded-xl border bg-card p-5">
        <div className="mb-2 flex items-center gap-2 text-sm font-medium">
          <KeyRound className="size-4 text-muted-foreground" />
          兑换码
        </div>
        <Input
          value={code}
          onChange={(e) => {
            setCode(formatCode(e.target.value));
            reset();
          }}
          placeholder="WBXX-XXXX-XXXX-XXXX-XX"
          spellCheck={false}
          autoComplete="off"
          className="font-mono tracking-[0.14em]"
        />

        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" onClick={onVerify} disabled={!ready || checking || redeeming}>
            {checking ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : null}
            查询
          </Button>
          <Button onClick={onRedeem} disabled={!ready || redeeming || checking}>
            {redeeming ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : null}
            立即兑换并导入
          </Button>
        </div>

        {hint && (
          <p className={`mt-3 text-sm ${hint.tone === "ok" ? "text-emerald-600" : "text-destructive"}`}>
            {hint.text}
          </p>
        )}

        {result && (
          <div className="mt-4 rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-4">
            <div className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="size-4" />
              兑换成功，已导入 {result.imported} 个账号
              {result.overwritten > 0 ? `（覆盖同 uid 老账号 ${result.overwritten} 个）` : ""}
              {result.skipped > 0 ? `，跳过 ${result.skipped} 个` : ""}
            </div>
            <ul className="mt-3 space-y-1.5 text-sm text-muted-foreground">
              {result.accounts.map((a, i) => (
                <li key={`${a.uid}-${i}`} className="flex items-center justify-between gap-3">
                  <span className="truncate">{a.nickname || a.email || a.uid || "账号"}</span>
                  <span className="shrink-0 text-xs">{a.email}</span>
                </li>
              ))}
            </ul>
            <Button variant="outline" className="mt-4" onClick={() => navigate("/")}>
              去账号管理查看
              <ArrowRight className="ml-1.5 size-4" />
            </Button>
          </div>
        )}
      </section>

      {SHOP_URL ? (
        <section className="mt-5 rounded-xl border bg-card p-5">
          <div className="mb-1 flex items-center gap-2 text-sm font-medium">
            <ShoppingBag className="size-4 text-muted-foreground" />
            还没有兑换码？
          </div>
          <p className="mb-3 text-sm text-muted-foreground">前往商城购买，付款后自动发码。</p>
          <Button variant="outline" onClick={() => window.open(SHOP_URL, "_blank")}>
            打开商城
            <ExternalLink className="ml-1.5 size-4" />
          </Button>
        </section>
      ) : null}

      <section className="mt-5">
        <button
          type="button"
          className="text-xs text-muted-foreground underline-offset-4 hover:underline"
          onClick={() => setShowAdvanced((v) => !v)}
        >
          {showAdvanced ? "收起高级设置" : "高级设置（自定义发货服务器）"}
        </button>
        {showAdvanced && (
          <div className="mt-2">
            <Input
              value={server}
              onChange={(e) => setServer(e.target.value)}
              placeholder="留空使用默认服务器"
              spellCheck={false}
              className="font-mono text-xs"
            />
            <p className="mt-1.5 text-xs text-muted-foreground">
              仅在你自建发货服务时需要填写，例如 http://1.2.3.4:8088/wbapi
            </p>
          </div>
        )}
      </section>

      <PayQrDialog
        order={payOrder}
        open={payOrder !== null}
        onOpenChange={(open) => {
          if (!open) setPayOrder(null);
        }}
      />
    </div>
  );
}
