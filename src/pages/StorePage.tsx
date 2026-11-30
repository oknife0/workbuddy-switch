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
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { isWebui, redeemAccounts, verifyRedeemCode } from "@/lib/api";
import { cloudConfigError, cloudConfigured } from "@/lib/cloud";
import {
  cancelOrder,
  createOrder,
  getOrderByPickup,
  getSellerPublicConfig,
  listPackages,
  markRedeemed,
} from "@/lib/store-api";
import { formatCents, normalizePickupCode } from "@/lib/store-format";
import type { Package, SellerPublicConfig, StoreOrder } from "@/lib/store-types";
import { OrderStatusBadge } from "@/components/store/OrderStatusBadge";
import { PackageCard } from "@/components/store/PackageCard";
import { PayQrDialog } from "@/components/store/PayQrDialog";

/** 商城地址：可用 VITE_SHOP_URL 覆盖，默认指向 wbswitch 自建商城。 */
const DEFAULT_SHOP_URL = "http://47.251.42.206:8090/wbapi/buy";
const SHOP_URL =
  (import.meta.env.VITE_SHOP_URL as string | undefined)?.trim() || DEFAULT_SHOP_URL;

type RedeemResult = {
  total: number;
  imported: number;
  skipped: number;
  overwritten: number;
  accounts: { email: string; nickname: string; uid: string }[];
};

/** 兑换码输入自动分组：WBXX-XXXX-XXXX-XXXX-XX */
function formatCode(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 18);
  const head = clean.slice(0, 4);
  const rest = clean.slice(4);
  const groups = rest.match(/.{1,4}/g) ?? [];
  return [head, ...groups].filter(Boolean).join("-");
}

const digitCount = (code: string) => code.replace(/[^A-Z0-9]/g, "").length;

function asMessage(error: unknown): string {
  return error instanceof Error ? error.message : "请求失败";
}

export default function StorePage() {
  const navigate = useNavigate();

  // —— 手动兑换（16 位兑换码） ——
  const [code, setCode] = useState("");
  const [server, setServer] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [checking, setChecking] = useState(false);
  const [redeeming, setRedeeming] = useState(false);
  const [hint, setHint] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [result, setResult] = useState<RedeemResult | null>(null);

  // —— 套餐购买 ——
  const [packages, setPackages] = useState<Package[]>([]);
  const [packagesLoading, setPackagesLoading] = useState(true);
  const [packagesError, setPackagesError] = useState<string | null>(null);
  const [sellerConfig, setSellerConfig] = useState<SellerPublicConfig | null>(null);
  const [buyingId, setBuyingId] = useState<number | null>(null);
  const [activeOrder, setActiveOrder] = useState<StoreOrder | null>(null);
  const [payOpen, setPayOpen] = useState(false);

  // —— 凭取货码查询 ——
  const [pickupInput, setPickupInput] = useState("");
  const [lookupOrder, setLookupOrder] = useState<StoreOrder | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupRedeeming, setLookupRedeeming] = useState(false);

  const cloudReady = cloudConfigured();
  const ready = digitCount(code) >= 16;
  const serverArg = server.trim() || undefined;

  const resetManual = useCallback(() => {
    setResult(null);
    setHint(null);
  }, []);

  // 拉取套餐与卖家公开配置。
  useEffect(() => {
    if (!cloudReady) {
      setPackagesLoading(false);
      setPackagesError(cloudConfigError());
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [pkgs, cfg] = await Promise.all([listPackages(), getSellerPublicConfig()]);
        if (cancelled) return;
        setPackages(pkgs);
        setSellerConfig(cfg);
        setPackagesError(null);
      } catch (cause) {
        if (cancelled) return;
        setPackagesError(asMessage(cause));
      } finally {
        if (!cancelled) setPackagesLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cloudReady]);

  const handleBuy = useCallback(async (pkg: Package) => {
    setBuyingId(pkg.id);
    try {
      const order = await createOrder(pkg.id);
      setActiveOrder(order);
      setPayOpen(true);
    } catch (cause) {
      toast.error("下单失败", { description: asMessage(cause) });
    } finally {
      setBuyingId(null);
    }
  }, []);

  /** 兑换（对话框 / 查询区共用）：先复用发货服务导入，再回写云端状态。 */
  const doRedeem = useCallback(
    async (order: StoreOrder): Promise<void> => {
      if (!order.redeem_code) throw new Error("订单缺少兑换码");
      if (isWebui()) throw new Error("网页版不支持兑换，请使用桌面客户端");
      const r = await redeemAccounts(order.redeem_code, serverArg);
      setResult(r);
      toast.success(`已导入 ${r.imported} 个账号`);
      try {
        await markRedeemed(order.pickup_code);
      } catch {
        // 回写失败不影响账号已导入的事实，轮询会继续尝试显示最新状态。
      }
    },
    [serverArg],
  );

  const handleCancel = useCallback(async (order: StoreOrder): Promise<void> => {
    await cancelOrder(order.pickup_code);
    toast.info("订单已取消");
  }, []);

  const handleLookup = useCallback(async () => {
    const normalized = normalizePickupCode(pickupInput);
    if (normalized.length < 8) {
      setLookupError("取货码应为 8 位");
      setLookupOrder(null);
      return;
    }
    setLookupLoading(true);
    setLookupError(null);
    try {
      const order = await getOrderByPickup(normalized);
      setLookupOrder(order);
    } catch (cause) {
      setLookupOrder(null);
      setLookupError(asMessage(cause));
    } finally {
      setLookupLoading(false);
    }
  }, [pickupInput]);

  const handleLookupRedeem = useCallback(async () => {
    if (!lookupOrder) return;
    setLookupRedeeming(true);
    try {
      await doRedeem(lookupOrder);
      const latest = await getOrderByPickup(lookupOrder.pickup_code);
      setLookupOrder(latest);
    } catch (cause) {
      toast.error("兑换失败", { description: asMessage(cause) });
    } finally {
      setLookupRedeeming(false);
    }
  }, [doRedeem, lookupOrder]);

  // —— 手动兑换（16 位兑换码） ——
  const onVerify = async () => {
    if (!ready) return setHint({ tone: "bad", text: "兑换码应为 16 位字符" });
    setChecking(true);
    try {
      const r = await verifyRedeemCode(code, serverArg);
      if (r.status === "used") return setHint({ tone: "bad", text: "这个兑换码已经被使用过了" });
      if (r.status === "revoked") return setHint({ tone: "bad", text: "这个兑换码已作废，请联系卖家" });
      setHint({ tone: "ok", text: `可用：${r.bundleName} · 含 ${r.count} 个账号` });
    } catch (e) {
      setHint({ tone: "bad", text: asMessage(e) });
    } finally {
      setChecking(false);
    }
  };

  const onRedeem = async () => {
    if (!ready) return setHint({ tone: "bad", text: "兑换码应为 16 位字符" });
    setRedeeming(true);
    resetManual();
    try {
      const r = await redeemAccounts(code, serverArg);
      setResult(r);
      toast.success(`已导入 ${r.imported} 个账号`);
    } catch (e) {
      setHint({ tone: "bad", text: asMessage(e) });
    } finally {
      setRedeeming(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl px-6 py-8">
      <header className="mb-6">
        <h1 className="text-lg font-medium tracking-tight">购买与兑换</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          选购套餐后按金额转账，卖家确认到账自动发码；凭取货码可随时查询订单。
        </p>
      </header>

      {isWebui() && (
        <div className="mb-5 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm">
          网页版不支持导入账号，请使用桌面客户端兑换。
        </div>
      )}

      {/* —— 套餐购买 —— */}
      <section className="rounded-xl border bg-card p-5">
        <div className="mb-3 flex items-center gap-2 text-sm font-medium">
          <ShoppingBag className="size-4 text-muted-foreground" />
          选购套餐
        </div>

        {!cloudReady ? (
          <div className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            {cloudConfigError()}
          </div>
        ) : packagesError ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-6 text-center text-sm text-destructive">
            {packagesError}
          </div>
        ) : packagesLoading ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : packages.length === 0 ? (
          <div className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
            暂无上架套餐，请联系卖家
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {packages.map((pkg) => (
              <PackageCard key={pkg.id} pkg={pkg} busy={buyingId === pkg.id} onBuy={(p) => void handleBuy(p)} />
            ))}
          </div>
        )}
      </section>

      {/* —— 凭取货码查询 —— */}
      {cloudReady && (
        <section className="mt-5 rounded-xl border bg-card p-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-medium">
            <KeyRound className="size-4 text-muted-foreground" />
            凭取货码查询订单
          </div>
          <div className="flex gap-2">
            <Input
              value={pickupInput}
              onChange={(e) => setPickupInput(normalizePickupCode(e.target.value))}
              placeholder="8 位取货码"
              spellCheck={false}
              autoComplete="off"
              className="font-mono tracking-[0.14em]"
            />
            <Button variant="outline" onClick={() => void handleLookup()} disabled={lookupLoading}>
              {lookupLoading ? <Loader2 className="size-4 animate-spin" /> : <Search className="size-4" />}
              查询
            </Button>
          </div>

          {lookupError && <p className="mt-3 text-sm text-destructive">{lookupError}</p>}

          {lookupOrder && (
            <div className="mt-4 rounded-lg border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-medium">
                  订单 {lookupOrder.pickup_code}
                  <OrderStatusBadge status={lookupOrder.status} />
                </div>
                <span className="text-lg font-semibold">{formatCents(lookupOrder.payable_amount_cents)}</span>
              </div>

              {lookupOrder.status === "code_issued" && lookupOrder.redeem_code && (
                <div className="mt-3 rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3">
                  <div className="text-xs text-muted-foreground">兑换码</div>
                  <div className="mt-0.5 font-mono text-base font-semibold tracking-[0.08em]">
                    {lookupOrder.redeem_code}
                  </div>
                  <Button
                    className="mt-3 w-full"
                    disabled={lookupRedeeming || isWebui()}
                    onClick={() => void handleLookupRedeem()}
                  >
                    {lookupRedeeming ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
                    一键兑换并导入
                  </Button>
                </div>
              )}

              {lookupOrder.status === "redeemed" && (
                <p className="mt-3 text-sm text-emerald-600">该订单已兑换完成。</p>
              )}
            </div>
          )}
        </section>
      )}

      {/* —— 已有兑换码直接导入（16 位发货服务兑换码） —— */}
      <section className="mt-5 rounded-xl border bg-card p-5">
        <div className="mb-2 flex items-center gap-2 text-sm font-medium">
          <KeyRound className="size-4 text-muted-foreground" />
          已有兑换码？直接导入
        </div>
        <p className="mb-3 text-sm text-muted-foreground">适用于卖家已直接提供兑换码的场景。</p>
        <Input
          value={code}
          onChange={(e) => {
            setCode(formatCode(e.target.value));
            resetManual();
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
          <Button onClick={onRedeem} disabled={!ready || redeeming || checking || isWebui()}>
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
            前往外部商城
          </div>
          <p className="mb-3 text-sm text-muted-foreground">也可以使用外部商城购买。</p>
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

      {activeOrder && sellerConfig ? (
        <PayQrDialog
          open={payOpen}
          onOpenChange={setPayOpen}
          order={activeOrder}
          sellerConfig={sellerConfig}
          onRedeem={doRedeem}
          onCancel={handleCancel}
        />
      ) : null}
    </div>
  );
}
