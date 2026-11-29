import { useCallback, useEffect, useState } from "react";
import type { CloudSession, OtpSignInChallenge } from "@tencent-ai/workbuddy-cloud-sdk";
import { Loader2, LogOut, SendHorizonal } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cloudConfigError, cloudConfigured, cloudErrorMessage, getCloud } from "@/lib/cloud";
import type { StoreOrder } from "@/lib/store-types";
import { useStoreOrders } from "@/lib/use-store-orders";
import { ConfirmPaymentDialog } from "@/components/store/ConfirmPaymentDialog";
import { OrderTable } from "@/components/store/OrderTable";

/** 卖家订单管理页：登录态识别卖家，未登录先走邮箱验证码登录。 */
export default function StoreOrdersPage() {
  const cloudReady = cloudConfigured();
  const [session, setSession] = useState<CloudSession | null | undefined>(undefined);
  const [email, setEmail] = useState("");
  const [challenge, setChallenge] = useState<OtpSignInChallenge | null>(null);
  const [otp, setOtp] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    if (!cloudReady) return;
    const { data, error } = await getCloud().auth.getSession();
    if (error) {
      setAuthError(cloudErrorMessage(error));
      setSession(null);
      return;
    }
    setSession(data);
  }, [cloudReady]);

  useEffect(() => {
    if (!cloudReady) {
      setSession(null);
      return;
    }
    void loadSession();
  }, [cloudReady, loadSession]);

  const sendOtp = useCallback(async () => {
    const target = email.trim();
    if (!target) {
      setAuthError("请输入邮箱");
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    try {
      const { data, error } = await getCloud().auth.signInWithOtp({ email: target });
      if (error) throw error;
      setChallenge(data);
    } catch (cause) {
      setAuthError(cloudErrorMessage(cause));
    } finally {
      setAuthBusy(false);
    }
  }, [email]);

  const verifyOtp = useCallback(async () => {
    if (!challenge || !otp.trim()) return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const { data, error } = await challenge.verify({ token: otp.trim() });
      if (error) throw error;
      setSession(data);
      setChallenge(null);
      setOtp("");
    } catch (cause) {
      setAuthError(cloudErrorMessage(cause));
    } finally {
      setAuthBusy(false);
    }
  }, [challenge, otp]);

  const logout = useCallback(async () => {
    try {
      await getCloud().auth.signOut();
    } finally {
      setSession(null);
    }
  }, []);

  if (!cloudReady) {
    return (
      <div className="mx-auto w-full max-w-2xl px-6 py-8">
        <Header />
        <div className="rounded-xl border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
          {cloudConfigError()}
        </div>
      </div>
    );
  }

  if (session === undefined) {
    return (
      <div className="mx-auto w-full max-w-2xl px-6 py-8">
        <Header />
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          正在读取登录状态…
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="mx-auto w-full max-w-2xl px-6 py-8">
        <Header />
        <section className="rounded-xl border bg-card p-5">
          <div className="mb-3 text-sm font-medium">卖家登录</div>
          {!challenge ? (
            <div className="space-y-3">
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="卖家邮箱"
                autoComplete="email"
              />
              <Button className="w-full" disabled={authBusy} onClick={() => void sendOtp()}>
                {authBusy ? <Loader2 className="size-4 animate-spin" /> : <SendHorizonal className="size-4" />}
                发送验证码
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                验证码已发送至 {email.trim()}，请输入验证码完成登录。
              </p>
              <Input
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/[^0-9]/g, ""))}
                placeholder="验证码"
                inputMode="numeric"
                autoComplete="one-time-code"
              />
              <div className="flex gap-2">
                <Button variant="outline" className="flex-1" disabled={authBusy} onClick={() => setChallenge(null)}>
                  返回
                </Button>
                <Button className="flex-1" disabled={authBusy || !otp.trim()} onClick={() => void verifyOtp()}>
                  {authBusy ? <Loader2 className="size-4 animate-spin" /> : null}
                  验证并登录
                </Button>
              </div>
            </div>
          )}
          {authError && <p className="mt-3 text-sm text-destructive">{authError}</p>}
        </section>
      </div>
    );
  }

  return <SellerOrdersView email={session.user.email ?? session.user.name ?? session.user.id} onLogout={() => void logout()} />;
}

function Header() {
  return (
    <header className="mb-6">
      <h1 className="text-lg font-medium tracking-tight">订单管理</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        查看待确认订单，确认到账后自动占用库存兑换码并发码。
      </p>
    </header>
  );
}

function SellerOrdersView({ email, onLogout }: { email: string; onLogout: () => void }) {
  const { orders, loading, error, refresh, confirm } = useStoreOrders();
  const [confirmTarget, setConfirmTarget] = useState<StoreOrder | null>(null);

  const handleConfirm = useCallback(
    async (order: StoreOrder) => {
      await confirm(order.pickup_code);
    },
    [confirm],
  );

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8">
      <header className="mb-6 flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-medium tracking-tight">订单管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            已登录：{email}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onLogout}>
          <LogOut className="size-4" />
          退出登录
        </Button>
      </header>

      {error && (
        <div className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <OrderTable
        orders={orders}
        loading={loading}
        onRefresh={() => void refresh()}
        onConfirm={setConfirmTarget}
      />

      <ConfirmPaymentDialog
        open={confirmTarget !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmTarget(null);
        }}
        order={confirmTarget}
        onConfirm={handleConfirm}
      />
    </div>
  );
}
