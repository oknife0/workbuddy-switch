import { createWorkBuddyCloud } from "@tencent-ai/workbuddy-cloud-sdk";

/**
 * WorkBuddy 云服务客户端单例。
 *
 * 配置来自 publicConfig 对应的构建期环境变量：
 *  - VITE_CLOUD_ENDPOINT          数据面 base URL（必填）
 *  - VITE_CLOUD_PUBLISHABLE_KEY   wbpk_ 开头的半公开 key（必填）
 *  - VITE_CLOUD_OAUTH_RELAY_BASE_URL  网页 OAuth Relay（可选）
 *
 * 未注入时优雅降级：页面显示「云端未配置」而非在模块加载 / 初始化时崩溃。
 */

export type CloudPublicConfig = {
  endpoint: string;
  publishableKey: string;
  oauthRelayBaseUrl?: string;
};

type CloudClient = ReturnType<typeof createWorkBuddyCloud>;

function env(name: string): string {
  const value: unknown = import.meta.env[name];
  return typeof value === "string" ? value.trim() : "";
}

function readPublicConfig(): CloudPublicConfig | null {
  const endpoint = env("VITE_CLOUD_ENDPOINT");
  const publishableKey = env("VITE_CLOUD_PUBLISHABLE_KEY");
  const oauthRelayBaseUrl = env("VITE_CLOUD_OAUTH_RELAY_BASE_URL");

  if (!endpoint || !publishableKey) return null;
  return { endpoint, publishableKey, oauthRelayBaseUrl: oauthRelayBaseUrl || undefined };
}

let client: CloudClient | null = null;

/** 云端是否已配置（仅判断环境变量存在与否，不代表已可连通）。 */
export function cloudConfigured(): boolean {
  return readPublicConfig() !== null;
}

/** 未配置时返回可展示的中文原因；已配置返回 null。 */
export function cloudConfigError(): string | null {
  if (cloudConfigured()) return null;
  return "云端未配置：缺少 VITE_CLOUD_ENDPOINT / VITE_CLOUD_PUBLISHABLE_KEY 环境变量";
}

/** 获取单例客户端；未配置时抛错。调用方应先检查 cloudConfigured()。 */
export function getCloud(): CloudClient {
  const cfg = readPublicConfig();
  if (!cfg) {
    throw new Error(cloudConfigError() ?? "云端未配置");
  }
  if (!client) {
    client = createWorkBuddyCloud({
      endpoint: cfg.endpoint,
      publishableKey: cfg.publishableKey,
      oauthRelayBaseUrl: cfg.oauthRelayBaseUrl,
    });
  }
  return client;
}

/** 将 SDK 错误对象或任意异常转为可展示中文信息。 */
export function cloudErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return typeof error === "string" ? error : "云端请求失败";
  }
  const code = (error as { code?: string }).code;
  if (code === "23505") return "金额或取货码已被占用，请重试";
  if (code === "42501" || code === "PGRST301") return "无权限或未登录，请先登录";
  if (code === "42P01") return "云端数据表未初始化，请联系卖家";
  if (code === "401" || code === "MISSING_CREDENTIALS" || code === "ACCESS_TOKEN_KID_INVALID") {
    return "云端凭据失效，请重新登录或联系卖家";
  }
  return error.message || "云端请求失败";
}
