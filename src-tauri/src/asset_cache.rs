//! The asset-cache:// picture handler and the background picture sync.
//! Moved out of main.rs (Phase 4).
use super::*;

/// Asynchronous handler for `asset-cache://` URLs.
/// Example: `asset-cache://browse.wf/WFCD/icon.png` -> `https://browse.wf/WFCD/icon.png`
/// It checks if the image exists in the local `image_cache` directory.
/// If yes, serves it. If no, fetches via HTTP, saves it, and serves it.
pub(crate) fn handle_asset_cache_request<R: tauri::Runtime>(
    _ctx: tauri::UriSchemeContext<'_, R>,
    request: tauri::http::Request<Vec<u8>>,
    responder: tauri::UriSchemeResponder,
) {
    let uri = request.uri().clone();
    let path = uri.path();
    let host = uri.authority().map(|a| a.as_str()).unwrap_or("");
    let mut full_path = format!("{}{}", host, path);

    if let Some(idx) = full_path.find("content.warframe.com") {
        full_path = full_path[idx..].to_string();
    } else if let Some(idx) = full_path.find("browse.wf") {
        full_path = full_path[idx..].to_string();
    }

    let raw_rel = full_path.trim_start_matches('/').replace("browse.wf/", "").replace("content.warframe.com/PublicExport/", "");
    let target_url = if full_path.contains("content.warframe.com") {
        format!("https://{}", full_path.trim_start_matches('/'))
    } else {
        format!("https://content.warframe.com/PublicExport/{}", raw_rel)
    };

    let cache_dir = get_data_root().join("image_cache");
    let safe_path = full_path.trim_start_matches('/').replace("..", "").replace(":", "_").replace("\\", "_");
    let local_file = cache_dir.join(&safe_path);

    // Also check if the raw file exists in card-images or UI assets
    let card_images_file = get_data_root().join("data/assets/card-images").join(&raw_rel);
    let ui_file = get_data_root().join("data/assets/ui").join(&raw_rel);

    tauri::async_runtime::spawn(async move {
        // 1. Try local card-images or UI assets
        if card_images_file.exists() {
            if let Ok(bytes) = std::fs::read(&card_images_file) {
                let mime = mime_guess::from_path(&card_images_file).first_or_octet_stream().to_string();
                let resp = tauri::http::Response::builder()
                    .header("Access-Control-Allow-Origin", "*")
                    .header("Content-Type", mime)
                    .body(bytes)
                    .unwrap();
                responder.respond(resp);
                return;
            }
        }
        if ui_file.exists() {
            if let Ok(bytes) = std::fs::read(&ui_file) {
                let mime = mime_guess::from_path(&ui_file).first_or_octet_stream().to_string();
                let resp = tauri::http::Response::builder()
                    .header("Access-Control-Allow-Origin", "*")
                    .header("Content-Type", mime)
                    .body(bytes)
                    .unwrap();
                responder.respond(resp);
                return;
            }
        }

        // 2. Try to read from cache
        if local_file.exists() {
            if let Ok(bytes) = std::fs::read(&local_file) {
                let mime = mime_guess::from_path(&local_file).first_or_octet_stream().to_string();
                let resp = tauri::http::Response::builder()
                    .header("Access-Control-Allow-Origin", "*")
                    .header("Content-Type", mime)
                    .body(bytes)
                    .unwrap();
                responder.respond(resp);
                return;
            }
        }

        // 3. Fetch from network with real User-Agent
        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(10))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36")
            .build();

        if let Ok(client) = client {
            if let Ok(resp) = client.get(&target_url).send().await {
                if resp.status().is_success() {
                    if let Ok(bytes) = resp.bytes().await {
                        let bytes_vec = bytes.to_vec();
                        if let Some(parent) = local_file.parent() {
                            let _ = std::fs::create_dir_all(parent);
                        }
                        let _ = std::fs::write(&local_file, &bytes_vec);

                        let mime = mime_guess::from_path(&local_file).first_or_octet_stream().to_string();
                        let response = tauri::http::Response::builder()
                            .header("Access-Control-Allow-Origin", "*")
                            .header("Content-Type", mime)
                            .body(bytes_vec)
                            .unwrap();
                        responder.respond(response);
                        return;
                    }
                }
            }
        }

        // 4. Return transparent 1x1 fallback instead of failing with 404
        static TRANSPARENT_PNG: &[u8] = &[
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
            0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
            0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
            0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
            0x42, 0x60, 0x82
        ];
        responder.respond(
            tauri::http::Response::builder()
                .status(200)
                .header("Access-Control-Allow-Origin", "*")
                .header("Content-Type", "image/png")
                .body(TRANSPARENT_PNG.to_vec())
                .unwrap(),
        );
    });
}


pub(crate) fn start_background_asset_sync() {
    tauri::async_runtime::spawn(async move {
        // Wait a few seconds for the app to start up and UI to render
        tokio::time::sleep(std::time::Duration::from_secs(5)).await;

        // Every other reader of the export directory in this file goes
        // through resolve_path("data/export") - this was the one place
        // still joining "export" directly onto the data root (missing the
        // "data/" segment), so it silently scanned a nonexistent directory
        // and always found zero images to prefetch (GitHub issue #109,
        // DATA-ASSET-002; confirmed live via the "[background-sync] Found 0
        // unique images to sync" log line every run).
        let export_dir = resolve_path("data/export");
        let cache_dir = get_data_root().join("image_cache");

        let mut image_urls = Vec::new();

        if let Ok(entries) = std::fs::read_dir(&export_dir) {
            for entry in entries.flatten() {
                if let Ok(file_type) = entry.file_type() {
                    if file_type.is_file() {
                        if let Ok(text) = std::fs::read_to_string(entry.path()) {
                            for chunk in text.split('"') {
                                if (chunk.starts_with("/Lotus/") || chunk.starts_with("/Weapons/") || chunk.starts_with("\\/Lotus\\/")) 
                                    && (chunk.ends_with(".png") || chunk.ends_with(".jpg")) 
                                {
                                    let clean_chunk = chunk.replace("\\/", "/");
                                    image_urls.push(format!("https://browse.wf{}", clean_chunk));
                                }
                            }
                        }
                    }
                }
            }
        }

        image_urls.sort();
        image_urls.dedup();
        
        println!("[background-sync] Found {} unique images to sync.", image_urls.len());

        let client = reqwest::Client::new();
        for url in image_urls {
            let uri: reqwest::Url = match url.parse() {
                Ok(u) => u,
                Err(_) => continue,
            };
            
            let host = uri.host_str().unwrap_or("");
            let path = uri.path();
            let full_path = format!("{}{}", host, path);
            let safe_path = full_path.trim_start_matches('/').replace("..", "");
            let local_file = cache_dir.join(&safe_path);

            if !local_file.exists() {
                // Throttle downloads slightly to avoid locking the disk/network
                tokio::time::sleep(std::time::Duration::from_millis(25)).await;
                
                if let Ok(resp) = client.get(&url).send().await {
                    if resp.status().is_success() {
                        if let Ok(bytes) = resp.bytes().await {
                            if let Some(parent) = local_file.parent() {
                                let _ = std::fs::create_dir_all(parent);
                            }
                            let _ = std::fs::write(&local_file, &bytes);
                        }
                    }
                }
            }
        }
        println!("[background-sync] Finished background cache sync.");
    });
}
