use reqwest::Client;
use serde_json::json;
use std::sync::OnceLock;
use std::time::Duration;

static MARKET_BASE_URL: OnceLock<String> = OnceLock::new();

fn market_base_url() -> &'static str {
    MARKET_BASE_URL.get_or_init(|| {
        std::env::var("KO_MARKET_BASE_URL")
            .ok()
            .map(|url| url.trim().trim_end_matches('/').to_string())
            .filter(|url| !url.is_empty())
            .unwrap_or_else(|| "https://api.warframe.market".to_string())
    })
}

/// Capture the address before app services start; all five actions share it.
pub fn initialize() {
    let _ = market_base_url();
}

/// Message for a failed Warframe.Market request. reqwest's own text ("error sending request for url")
/// hides whether the request timed out, could not connect or failed in DNS/TLS, so name the kind and
/// append the underlying cause chain.
fn network_error(e: &reqwest::Error) -> String {
    let kind = if e.is_timeout() {
        "timed out"
    } else if e.is_connect() {
        "could not connect"
    } else if e.is_request() {
        "request failed"
    } else {
        "network failure"
    };
    let mut message = format!("Network error connecting to Warframe.Market ({kind}): {e}");
    let mut source = std::error::Error::source(e);
    while let Some(cause) = source {
        message.push_str(&format!(" <- {cause}"));
        source = cause.source();
    }
    message
}

fn clean_token(token: &str) -> String {
    let t = token
        .trim()
        .trim_matches('"')
        .trim_matches('\'')
        .trim();

    if t.eq_ignore_ascii_case("Bearer") || t.eq_ignore_ascii_case("JWT") {
        return String::new();
    }

    if let Some(stripped) = t.strip_prefix("JWT=") {
        stripped.trim().to_string()
    } else if let Some(stripped) = t.strip_prefix("JWT ") {
        stripped.trim().to_string()
    } else if let Some(stripped) = t.strip_prefix("Bearer ") {
        stripped.trim().to_string()
    } else {
        t.to_string()
    }
}

fn build_client() -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {}", e))
}

pub async fn post_market_order(
    token: String,
    item_id: String,
    plat_price: i32,
    quantity: i32,
    rank: Option<i32>,
) -> Result<(), String> {
    let clean = clean_token(&token);
    if clean.is_empty() {
        return Err("Warframe.Market JWT token is missing. Please configure it in Settings.".to_string());
    }

    let client = build_client()?;
    let mut payload = json!({
        "itemId": item_id,
        "type": "sell",
        "platinum": plat_price,
        "quantity": quantity,
        "visible": true
    });

    if let Some(r) = rank {
        payload.as_object_mut().unwrap().insert("rank".to_string(), json!(r));
    }

    let url = format!("{}/v2/order", market_base_url());
    let res = client
        .post(url)
        .header("Authorization", format!("Bearer {}", clean))
        .header("Cookie", format!("JWT={}", clean))
        .header("Language", "en")
        .header("Accept", "application/json")
        .header("Platform", "pc")
        .header("Crossplay", "true")
        .header("User-Agent", "KiedasOrbiter/1.3.3")
        .json(&payload)
        .send()
        .await
        .map_err(|e| network_error(&e))?;

    let status = res.status();
    if status.is_success() {
        Ok(())
    } else {
        let text = res.text().await.unwrap_or_else(|_| "Unknown error body".to_string());
        Err(format!("Warframe.Market API error ({}): {}", status, text))
    }
}

pub async fn get_my_market_orders(token: String) -> Result<String, String> {
    let clean = clean_token(&token);
    if clean.is_empty() {
        return Err("Warframe.Market JWT token is missing. Please configure it in Settings.".to_string());
    }

    let client = build_client()?;
    let url = format!("{}/v2/orders/my", market_base_url());

    let res = client
        .get(url)
        .header("Authorization", format!("Bearer {}", clean))
        .header("Cookie", format!("JWT={}", clean))
        .header("Language", "en")
        .header("Accept", "application/json")
        .header("Platform", "pc")
        .header("Crossplay", "true")
        .header("User-Agent", "KiedasOrbiter/1.3.3")
        .send()
        .await
        .map_err(|e| network_error(&e))?;

    let status = res.status();
    let text = res.text().await.unwrap_or_else(|_| "Unknown error body".to_string());
    if status.is_success() {
        Ok(text)
    } else {
        Err(format!("Warframe.Market API error ({}): {}", status, text))
    }
}

pub async fn delete_market_order(token: String, order_id: String) -> Result<(), String> {
    let clean = clean_token(&token);
    if clean.is_empty() {
        return Err("Warframe.Market JWT token is missing.".to_string());
    }

    let client = build_client()?;
    let url = format!("{}/v2/order/{}", market_base_url(), order_id.trim());

    let res = client
        .delete(&url)
        .header("Authorization", format!("Bearer {}", clean))
        .header("Cookie", format!("JWT={}", clean))
        .header("Language", "en")
        .header("Accept", "application/json")
        .header("Platform", "pc")
        .header("Crossplay", "true")
        .header("User-Agent", "KiedasOrbiter/1.3.3")
        .send()
        .await
        .map_err(|e| network_error(&e))?;

    let status = res.status();
    if status.is_success() {
        Ok(())
    } else {
        let text = res.text().await.unwrap_or_else(|_| "Unknown error body".to_string());
        Err(format!("Warframe.Market API error ({}): {}", status, text))
    }
}

pub async fn update_market_order(
    token: String,
    order_id: String,
    platinum: Option<i32>,
    quantity: Option<i32>,
    visible: Option<bool>,
) -> Result<(), String> {
    let clean = clean_token(&token);
    if clean.is_empty() {
        return Err("Warframe.Market JWT token is missing.".to_string());
    }

    let client = build_client()?;
    let url = format!("{}/v2/order/{}", market_base_url(), order_id.trim());

    let mut payload = json!({});
    if let Some(p) = platinum {
        payload.as_object_mut().unwrap().insert("platinum".to_string(), json!(p));
    }
    if let Some(q) = quantity {
        payload.as_object_mut().unwrap().insert("quantity".to_string(), json!(q));
    }
    if let Some(v) = visible {
        payload.as_object_mut().unwrap().insert("visible".to_string(), json!(v));
    }

    let res = client
        .patch(&url)
        .header("Authorization", format!("Bearer {}", clean))
        .header("Cookie", format!("JWT={}", clean))
        .header("Language", "en")
        .header("Accept", "application/json")
        .header("Platform", "pc")
        .header("Crossplay", "true")
        .header("User-Agent", "KiedasOrbiter/1.3.3")
        .json(&payload)
        .send()
        .await
        .map_err(|e| network_error(&e))?;

    let status = res.status();
    if status.is_success() {
        Ok(())
    } else {
        let text = res.text().await.unwrap_or_else(|_| "Unknown error body".to_string());
        Err(format!("Warframe.Market API error ({}): {}", status, text))
    }
}

pub async fn close_market_order(token: String, order_id: String, quantity: i32) -> Result<(), String> {
    let clean = clean_token(&token);
    if clean.is_empty() {
        return Err("Warframe.Market JWT token is missing.".to_string());
    }

    let client = build_client()?;
    let url = format!("{}/v2/order/{}/close", market_base_url(), order_id.trim());

    let payload = json!({
        "quantity": quantity
    });

    let res = client
        .post(&url)
        .header("Authorization", format!("Bearer {}", clean))
        .header("Cookie", format!("JWT={}", clean))
        .header("Language", "en")
        .header("Accept", "application/json")
        .header("Platform", "pc")
        .header("Crossplay", "true")
        .header("User-Agent", "KiedasOrbiter/1.3.3")
        .json(&payload)
        .send()
        .await
        .map_err(|e| network_error(&e))?;

    let status = res.status();
    if status.is_success() {
        Ok(())
    } else {
        let text = res.text().await.unwrap_or_else(|_| "Unknown error body".to_string());
        Err(format!("Warframe.Market API error ({}): {}", status, text))
    }
}

#[cfg(test)]
mod tests {
    use super::clean_token;

    #[test]
    fn clean_token_rejects_bare_bearer_and_jwt() {
        for empty in ["", "   ", "Bearer", "Bearer ", "bearer", "JWT", "JWT ", "jwt", "JWT=", "\"Bearer\"", "'JWT'"] {
            assert_eq!(clean_token(empty), "", "expected empty token for {empty:?}");
        }
        assert_eq!(clean_token("Bearer fake.jwt.token"), "fake.jwt.token");
        assert_eq!(clean_token("JWT=fake.jwt.token"), "fake.jwt.token");
    }
}
