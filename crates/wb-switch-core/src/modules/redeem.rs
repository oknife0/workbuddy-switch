//! 取货码兑换：向发货服务拉取账号包并在本地解密。
//!
//! 设计要点：
//! - 服务端只下发密文，密钥由取货码本身派生（SHA-256("wbs1|" + 归一化码)），
//!   即使传输走明文 HTTP，没有码也解不开账号内容。
//! - 一次一码：服务端在下发前已把码标记为 used，重放会返回 CODE_USED。

use aes_gcm::{aead::Aead, Aes256Gcm, KeyInit, Nonce};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

/// 默认发货服务地址（可被调用方覆盖）。
///
/// 注意：网页版兑换依赖 WebCrypto，非安全上下文下 `crypto.subtle` 不可用，
/// 故网页版走 HTTPS；桌面端（Tauri）不受此限制，可走 HTTP。
/// 当前指向 wbswitch 自建 wbapi（域名 NS 生效后改用 https://wbswitch.xyz/wbapi）。
pub const DEFAULT_SERVER: &str = "http://47.251.42.206:8090/wbapi";

/// 密钥派生前缀，必须与服务端保持一致。
const KEY_PREFIX: &str = "wbs1|";

/// 去掉分隔符并转大写，与服务端归一化规则一致。
pub fn normalize_code(code: &str) -> String {
    code.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

fn field<'a>(v: &'a Value, key: &str) -> Result<&'a str, String> {
    v.get(key)
        .and_then(|x| x.as_str())
        .ok_or_else(|| format!("发货响应缺少字段：{key}"))
}

fn b64(v: &str) -> Result<Vec<u8>, String> {
    B64.decode(v).map_err(|e| format!("响应解码失败：{e}"))
}

fn friendly_error(code: &str, status: u16) -> String {
    match code {
        "CODE_USED" => "这个取货码已经被使用过了".to_string(),
        "CODE_REVOKED" => "这个取货码已作废，请联系卖家".to_string(),
        "INVALID_CODE" => "取货码不存在，请检查是否输错".to_string(),
        "TOO_MANY" => "尝试次数过多，请 10 分钟后再试".to_string(),
        "BUNDLE_MISSING" => "账号包缺失，请联系卖家".to_string(),
        other => format!("兑换失败（HTTP {status}）：{other}"),
    }
}

/// 兑换取货码，返回账号对象数组（workbuddy-switch 导出格式）。
pub async fn redeem(server: &str, code: &str) -> Result<Vec<Value>, String> {
    let norm = normalize_code(code);
    if norm.len() < 16 {
        return Err("取货码长度不对，应为 16 位字符".to_string());
    }

    let url = format!("{}/api/redeem", server.trim_end_matches('/'));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))?;

    let resp = client
        .post(&url)
        .json(&json!({ "code": norm }))
        .send()
        .await
        .map_err(|e| format!("连接发货服务失败：{e}"))?;

    let status = resp.status().as_u16();
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("发货响应不是合法 JSON：{e}"))?;

    if body.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        let err = body.get("error").and_then(|v| v.as_str()).unwrap_or("UNKNOWN");
        return Err(friendly_error(err, status));
    }

    let iv = b64(field(&body, "iv")?)?;
    let tag = b64(field(&body, "tag")?)?;
    let mut data = b64(field(&body, "data")?)?;
    if iv.len() != 12 {
        return Err("响应格式异常（iv 长度不对）".to_string());
    }
    // AES-GCM 的 WebCrypto/Node 约定把 tag 拼在密文尾部
    data.extend_from_slice(&tag);

    let key = Sha256::digest(format!("{KEY_PREFIX}{norm}").as_bytes());
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| format!("密钥无效：{e}"))?;
    let plain = cipher
        .decrypt(Nonce::from_slice(&iv), data.as_slice())
        .map_err(|_| "解密失败：取货码与账号包不匹配".to_string())?;

    let parsed: Value = serde_json::from_slice(&plain).map_err(|e| format!("账号包解析失败：{e}"))?;
    let arr = parsed
        .as_array()
        .ok_or_else(|| "账号包格式错误：应为数组".to_string())?;
    if arr.is_empty() {
        return Err("账号包为空，请联系卖家".to_string());
    }
    Ok(arr.clone())
}

/// 仅查询取货码状态（不消耗）。
pub async fn verify(server: &str, code: &str) -> Result<Value, String> {
    let norm = normalize_code(code);
    let url = format!("{}/api/verify", server.trim_end_matches('/'));
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{e}"))?;
    let resp = client
        .post(&url)
        .json(&json!({ "code": norm }))
        .send()
        .await
        .map_err(|e| format!("连接发货服务失败：{e}"))?;
    let status = resp.status().as_u16();
    let body: Value = resp
        .json()
        .await
        .map_err(|e| format!("发货响应不是合法 JSON：{e}"))?;
    if body.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        let err = body.get("error").and_then(|v| v.as_str()).unwrap_or("UNKNOWN");
        return Err(friendly_error(err, status));
    }
    Ok(body)
}
