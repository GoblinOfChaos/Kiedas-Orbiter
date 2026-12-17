// TASK-113 hidden KDE Wayland capture check (run inside the private KWin session by inner-steps.sh).
//
// Sub-commands (one route each, one line per step, plus a final machine-parsable line):
//   kwin-capture monitor OUT.png [TRIES]
//       The app's whole-screen route: xcap Monitor::capture_image — on a Wayland
//       session type this is what src-tauri/src/ocr.rs capture_monitor_image uses
//       (xcap 0.4.1 goes to the KDE screenshot portal here).
//   kwin-capture window OUT.png [TRIES] [TITLE-SUBSTRING]
//       The app's window-grab fallback route: xcap Window::capture_image.
//   kwin-capture strip OUT.png [TRIES]
//       STAND-IN STRIP MEASUREMENT — NOT the app's old strip capture (reverted in
//       TASK-112): whole-screen capture via xcap Monitor::capture_image, then crop
//       of the reward row with the app's own strip geometry. Labelled as a
//       different measurement everywhere it appears.
//   kwin-capture match FILE.png [sx sy] [full|strip]
//       The app's own rarity-icon matching, ported VERBATIM from
//       src-tauri/src/ocr.rs (templates included from the app's own asset files).
//       Default: FILE is a full-screen picture, sx/sy derived like the app
//       (width/1920, height/1080) and the reward strip is cropped with the app's
//       geometry. "strip": FILE is already the cropped reward row, so sx/sy stay
//       at 1.0 and the anchor coordinates keep the crop origin, exactly the
//       in-strip math the app uses after its own crop.
use std::time::Instant;
use xcap::Monitor;

// ── Ported verbatim from src-tauri/src/ocr.rs (2026-11-13) ─────────────────────
// get_templates() incl. the app's own embedded template PNGs, CENTERS_1080P,
// CONFIG_4/3/2, TemplateData, precompute_template, ncc_at, score_config, the
// strip crop geometry and the min_score / near-miss deduction logic. Only the
// logging and the AppHandle plumbing are replaced, so the scores are directly
// comparable with the app's "[OCR] Attempt ... icon scores @ [...]" lines.

// The app embeds these at compile time (ocr.rs ~line 768); the paths below are the
// same files reached from this crate (src/ → kwin-capture → headless → scripts → repo root).
static RARITY_TEMPLATES: std::sync::OnceLock<Vec<image::RgbImage>> = std::sync::OnceLock::new();

fn get_templates() -> &'static Vec<image::RgbImage> {
    RARITY_TEMPLATES.get_or_init(|| {
        let raw: &[&[u8]] = &[
            include_bytes!("../../../../src-tauri/data/assets/ocr/rarity_rare.png"),
            include_bytes!("../../../../src-tauri/data/assets/ocr/rarity_uncommon.png"),
            include_bytes!("../../../../src-tauri/data/assets/ocr/rarity_common.png"),
        ];
        raw.iter()
            .filter_map(|bytes| image::load_from_memory(bytes).ok().map(|i| i.to_rgb8()))
            .collect()
    })
}

const CENTERS_1080P: [i32; 7] = [595, 717, 838, 960, 1080, 1202, 1323];
const CONFIG_4: &[usize] = &[0, 2, 4, 6];
const CONFIG_3: &[usize] = &[1, 3, 5];
const CONFIG_2: &[usize] = &[2, 4];

struct TemplateData {
    centered: Vec<f32>,
    fg_indices: Vec<usize>,
    norm: f32,
    w: u32,
    h: u32,
}

fn precompute_template(img: &image::RgbImage) -> Option<TemplateData> {
    let raw = img.as_raw();
    if raw.is_empty() { return None; }

    let mut fg_indices = Vec::new();
    for i in (0..raw.len()).step_by(3) {
        let brightness = raw[i] as f32 * 0.299 + raw[i+1] as f32 * 0.587 + raw[i+2] as f32 * 0.114;
        if brightness > 15.0 {
            fg_indices.push(i);
        }
    }
    if fg_indices.is_empty() { return None; }

    let mut sum = 0.0f32;
    for &idx in &fg_indices {
        sum += raw[idx] as f32 + raw[idx+1] as f32 + raw[idx+2] as f32;
    }
    let mean = sum / (fg_indices.len() * 3) as f32;

    let mut centered = vec![0.0f32; raw.len()];
    let mut sum_sq = 0.0f32;
    for &idx in &fg_indices {
        let r = raw[idx] as f32 - mean;
        let g = raw[idx+1] as f32 - mean;
        let b = raw[idx+2] as f32 - mean;
        centered[idx] = r;
        centered[idx+1] = g;
        centered[idx+2] = b;
        sum_sq += r*r + g*g + b*b;
    }
    let norm = sum_sq.sqrt();
    if norm < 1e-6 { return None; }

    Some(TemplateData { centered, fg_indices, norm, w: img.width(), h: img.height() })
}

fn ncc_at(strip: &image::RgbImage, tmpl: &TemplateData, cx: i32, cy: i32) -> f32 {
    let x0 = cx - tmpl.w as i32 / 2;
    let y0 = cy - tmpl.h as i32 / 2;
    if x0 < 0 || y0 < 0 { return 0.0; }
    let x0 = x0 as u32;
    let y0 = y0 as u32;
    if x0 + tmpl.w > strip.width() || y0 + tmpl.h > strip.height() { return 0.0; }

    let sw = strip.width() as usize;
    let raw = strip.as_raw();

    let mut p_sum = 0.0f32;
    for &t_idx in &tmpl.fg_indices {
        let dx = (t_idx / 3) as u32 % tmpl.w;
        let dy = (t_idx / 3) as u32 / tmpl.w;
        let p_idx = ((y0 + dy) as usize * sw + (x0 + dx) as usize) * 3;
        p_sum += raw[p_idx] as f32 + raw[p_idx + 1] as f32 + raw[p_idx + 2] as f32;
    }
    let p_mean = p_sum / (tmpl.fg_indices.len() * 3) as f32;

    let mut dot = 0.0f32;
    let mut p_sq = 0.0f32;
    for &t_idx in &tmpl.fg_indices {
        let dx = (t_idx / 3) as u32 % tmpl.w;
        let dy = (t_idx / 3) as u32 / tmpl.w;
        let p_idx = ((y0 + dy) as usize * sw + (x0 + dx) as usize) * 3;

        let r = raw[p_idx] as f32 - p_mean;
        let g = raw[p_idx + 1] as f32 - p_mean;
        let b = raw[p_idx + 2] as f32 - p_mean;

        dot += r * tmpl.centered[t_idx] + g * tmpl.centered[t_idx + 1] + b * tmpl.centered[t_idx + 2];
        p_sq += r * r + g * g + b * b;
    }

    let p_norm = p_sq.sqrt();
    if p_norm < 1e-6 { 0.0 } else { (dot / (tmpl.norm * p_norm)).clamp(-1.0, 1.0) }
}

fn score_config(slot_scores: &[f32; 7], indices: &[usize], min_score: f32) -> (f32, usize) {
    let above = indices.iter().filter(|&&i| slot_scores[i] >= min_score).count();
    let mean  = indices.iter().map(|&i| slot_scores[i]).sum::<f32>() / indices.len() as f32;
    (mean, above)
}

// ── End of verbatim port ───────────────────────────────────────────────────────

// The app's capture-validity rule (ocr.rs is_valid_capture): non-empty and not all-black.
fn is_valid_capture(img: &image::RgbaImage) -> bool {
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 { return false; }
    img.pixels().step_by(997).any(|p| p[0] != 0 || p[1] != 0 || p[2] != 0)
}

fn non_black_pct(img: &image::RgbaImage) -> f64 {
    let raw = img.as_raw();
    let mut px = 0usize;
    for c in raw.chunks_exact(4) {
        if c[0] != 0 || c[1] != 0 || c[2] != 0 { px += 1; }
    }
    100.0 * px as f64 / raw.len().max(1) as f64 / 4.0
}

// One full-screen capture, timed, with the app's own route name on the result line.
// Returns (first_try_ms, best_ms, image); all-black/empty captures are rejected exactly
// like the app's is_valid_capture, so they count as FAILED, never as a successful route.
fn monitor_capture(tries: usize) -> Option<(u128, u128, image::RgbaImage)> {
    let monitors = Monitor::all().ok()?;
    println!("STEP Monitor::all count={}", monitors.len());
    let m = monitors.into_iter().next()?;
    println!(
        "STEP monitor x={:?} y={:?} w={:?} h={:?}",
        m.x().ok(), m.y().ok(), m.width().ok(), m.height().ok()
    );
    let mut first = 0u128;
    let mut best = u128::MAX;
    let mut got: Option<image::RgbaImage> = None;
    for i in 1..=tries {
        let t = Instant::now();
        match m.capture_image() {
            Ok(img) => {
                let ms = t.elapsed().as_millis();
                if i == 1 { first = ms; }
                if ms < best { best = ms; }
                if !is_valid_capture(&img) {
                    println!("STEP capture_image try={i} ms={ms} INVALID (blank capture, discarded like the app does)");
                    continue;
                }
                println!("STEP capture_image try={i} ms={ms}");
                got = Some(img);
            }
            Err(e) => println!("STEP capture_image try={i} FAILED err={e}"),
        }
    }
    got.map(|img| (first, best, img))
}

// One window grab, timed. Returns (first_try_ms, best_ms, image).
fn window_capture(title: &str, tries: usize) -> Option<(u128, u128, image::RgbaImage)> {
    let ws = xcap::Window::all().ok()?;
    println!("STEP Window::all count={}", ws.len());
    let w = ws.iter().find(|w| w.title().as_deref().unwrap_or("").contains(title))?;
    let mut first = 0u128;
    let mut best = u128::MAX;
    let mut got: Option<image::RgbaImage> = None;
    for i in 1..=tries {
        let t = Instant::now();
        match w.capture_image() {
            Ok(img) => {
                let ms = t.elapsed().as_millis();
                if i == 1 { first = ms; }
                if ms < best { best = ms; }
                if !is_valid_capture(&img) {
                    println!("STEP window_capture_image try={i} ms={ms} INVALID (blank capture, discarded like the app does)");
                    continue;
                }
                println!("STEP window_capture_image try={i} ms={ms}");
                got = Some(img);
            }
            Err(e) => println!("STEP window_capture_image try={i} FAILED err={e}"),
        }
    }
    got.map(|img| (first, best, img))
}

// The successful whole-screen method, observed (not inferred): the patched private copy of
// xcap 0.4.1 used at build time writes the name of the branch that produced the picture to
// the file in TASK113_ROUTE_TRACE (and prints XCAP_SUCCESS_ROUTE=... on stderr). Set by
// inner-steps.sh per run; "not-observed" means the file was missing or empty.
fn observed_route() -> String {
    let text = std::env::var("TASK113_ROUTE_TRACE")
        .ok()
        .and_then(|path| std::fs::read_to_string(&path).ok())
        .unwrap_or_default();
    let trimmed = text.trim();
    if trimmed.is_empty() { "not-observed".to_string() } else { trimmed.to_string() }
}

fn capture_failed(route: &str, detail: &str) -> ! {
    println!("MEASURE FAILED route={route} err={detail}");
    std::process::exit(4);
}

fn non_black_line(img: &image::RgbaImage) -> String {
    format!("size={}x{} non_black_pct={:.1}", img.width(), img.height(), non_black_pct(img))
}

fn save_or_die(route: &str, img: &image::RgbaImage, out: &str) {
    match img.save(out) {
        Ok(()) => println!("RESULT method={route} saved={out}"),
        Err(e) => {
            println!("RESULT method={route} capture_ok_but_save_FAILED err={e}");
            std::process::exit(5);
        }
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let cmd = args.get(1).cloned().unwrap_or_default();
    println!(
        "ENV session_type={:?} wayland_display={:?} desktop={:?}",
        std::env::var("XDG_SESSION_TYPE").ok(),
        std::env::var("WAYLAND_DISPLAY").ok(),
        std::env::var("XDG_CURRENT_DESKTOP").ok()
    );
    match cmd.as_str() {
        // ── capture routes ──
        "monitor" => {
            let out = args.get(2).cloned().unwrap_or_else(|| "capture.png".into());
            let tries: usize = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(3);
            let route = "xcap_Monitor_capture_image (app whole-screen route: capture_monitor_image -> xcap Monitor on Wayland session_type)";
            match monitor_capture(tries) {
                Some((first, best, img)) => {
                    println!("STEP capture_image result {}", non_black_line(&img));
                    save_or_die("xcap_Monitor_capture_image", &img, &out);
                    println!(
                        "MEASURE route={route} observed_route={} ms={first} ms_best={best} size={}x{}",
                        observed_route(),
                        img.width(),
                        img.height()
                    );
                }
                None => capture_failed("xcap_Monitor_capture_image", "Monitor::all empty or every try failed"),
            }
        }
        "window" => {
            let out = args.get(2).cloned().unwrap_or_else(|| "window.png".into());
            let tries: usize = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(3);
            let title = args.get(4).cloned().unwrap_or_else(|| "reward-fixture".into());
            let route = format!("xcap_Window_capture_image (app window-grab fallback route, title~'{}')", title);
            match window_capture(&title, tries) {
                Some((first, best, img)) => {
                    println!("STEP window_capture_image result {}", non_black_line(&img));
                    save_or_die("xcap_Window_capture_image", &img, &out);
                    println!("MEASURE route={route} ms={first} ms_best={best} size={}x{}", img.width(), img.height());
                }
                None => capture_failed("xcap_Window_capture_image", &format!("no window with title containing '{title}', or every try failed")),
            }
        }
        "strip" => {
            let out = args.get(2).cloned().unwrap_or_else(|| "strip.png".into());
            let tries: usize = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(3);
            let route = "xcap_Monitor_capture_image+crop_strip (STAND-IN: whole-screen capture then crop of the reward row; DIFFERENT from the app's old strip capture, reverted in TASK-112)";
            match monitor_capture(tries) {
                Some((first, best, img)) => {
                    // The app converts its captured RGBA frame to RGB before cropping
                    // (ocr.rs: `DynamicImage::ImageRgba8(screen).to_rgb8()`).
                    let rgb_full = image::DynamicImage::ImageRgba8(img).to_rgb8();
                    // The app's strip crop geometry (ocr.rs, active_scale = 1.0 here):
                    // 810x100 centred on (960, 478) at 1920x1080, scaled by width/1920, height/1080.
                    let sx = rgb_full.width() as f64 / 1920.0;
                    let sy = rgb_full.height() as f64 / 1080.0;
                    let strip_x = ((960.0 - 810.0 / 2.0) * sx) as u32;
                    let strip_y = ((540.0 + (478.0 - 540.0) - 100.0 / 2.0) * sy) as u32;
                    let strip_w = (810.0 * sx).max(1.0) as u32;
                    let strip_h = (100.0 * sy).max(1.0) as u32;
                    let tc = Instant::now();
                    if strip_x + strip_w > rgb_full.width() || strip_y + strip_h > rgb_full.height() {
                        capture_failed("strip_crop", "reward strip outside image");
                    }
                    let strip = image::imageops::crop_imm(&rgb_full, strip_x, strip_y, strip_w, strip_h).to_image();
                    let crop_ms = tc.elapsed().as_millis();
                    match strip.save(&out) {
                        Ok(()) => println!("RESULT method=xcap_Monitor_capture_image+crop_strip saved={out}"),
                        Err(e) => {
                            println!("RESULT method=xcap_Monitor_capture_image+crop_strip capture_ok_but_save_FAILED err={e}");
                            std::process::exit(5);
                        }
                    }
                    println!(
                        "MEASURE route={route} observed_route={} ms={} capture_ms={} crop_ms={} capture_size={}x{} size={}x{}",
                        observed_route(),
                        first + crop_ms, first, crop_ms, rgb_full.width(), rgb_full.height(), strip.width(), strip.height());
                    let _ = best;
                }
                None => capture_failed("xcap_Monitor_capture_image+crop_strip", "Monitor::all empty or every try failed"),
            }
        }
        // ── the app's own icon matching, ported verbatim ──
        "match" => {
            let path = args.get(2).cloned().unwrap_or_default();
            // match FILE [sx sy] [full|strip]
            let mode = args.get(5).cloned().unwrap_or_else(|| "full".into());
            let precropped = match mode.as_str() {
                "strip" => true,
                "full" => false,
                other => { println!("MATCH FAILED err=bad mode '{other}'"); std::process::exit(6); }
            };
            let explicit_scale: Option<(f64, f64)> = match (args.get(3), args.get(4)) {
                (Some(a), Some(b)) => Some((
                    a.parse::<f64>().unwrap_or_else(|_| {
                        println!("MATCH FAILED err=bad sx '{a}'"); std::process::exit(6)
                    }),
                    b.parse::<f64>().unwrap_or_else(|_| {
                        println!("MATCH FAILED err=bad sy '{b}'"); std::process::exit(6)
                    }),
                )),
                _ => None,
            };
            let img = match image::open(&path) {
                Ok(i) => i.to_rgb8(),
                Err(e) => { println!("MATCH FAILED err=open {path}: {e}"); std::process::exit(6); }
            };
            let sw = img.width() as f64;
            let sh = img.height() as f64;
            let (sx, sy) = if let Some((a, b)) = explicit_scale {
                (a, b)
            } else if precropped {
                (1.0, 1.0) // FILE is already the cropped reward row
            } else {
                (sw / 1920.0, sh / 1080.0) // like the app: sx = width/1920, sy = height/1080
            };
            let active_scale = 1.0f64; // USER_UI_SCALE default (100 / 100)

            let match_start = Instant::now();
            let templates = get_templates();
            if templates.is_empty() {
                println!("MATCH FAILED err=no rarity templates loaded"); std::process::exit(6);
            }

            // ── Strip crop, app geometry (ocr.rs ~1092-1117) ──
            let base_strip_cx = 960.0;
            let base_strip_cy = 478.0;
            let scaled_strip_cx = base_strip_cx;
            let scaled_strip_cy = 540.0 + (base_strip_cy - 540.0) * active_scale;
            let scaled_strip_w = 810.0 * active_scale;
            let scaled_strip_h = 100.0 * active_scale;
            let scaled_strip_x = scaled_strip_cx - scaled_strip_w / 2.0;
            let scaled_strip_y = scaled_strip_cy - scaled_strip_h / 2.0;
            // In "strip" mode the crop is already applied, but the anchor coordinates keep the
            // crop origin so they land exactly where the app's own strip matching puts them.
            let (strip_x, strip_y, strip_w, strip_h) = if precropped {
                let (ox, oy) = ((scaled_strip_x * sx) as u32, (scaled_strip_y * sy) as u32);
                (ox, oy, img.width(), img.height())
            } else {
                let x = (scaled_strip_x * sx) as u32;
                let y = (scaled_strip_y * sy) as u32;
                let w = (scaled_strip_w * sx).max(1.0) as u32;
                let h = (scaled_strip_h * sy).max(1.0) as u32;
                (x, y, w, h)
            };
            if !precropped && (strip_x + strip_w > img.width() || strip_y + strip_h > img.height()) {
                println!("MATCH FAILED err=reward strip outside image size={}x{}", img.width(), img.height());
                std::process::exit(6);
            }
            let strip = if precropped {
                img.clone()
            } else {
                image::imageops::crop_imm(&img, strip_x, strip_y, strip_w, strip_h).to_image()
            };

            // ── Scale templates to current resolution + UI scale (ocr.rs ~1125-1140) ──
            let scaled_templates: Vec<TemplateData> = templates.iter().filter_map(|tmpl| {
                let tw = ((tmpl.width() as f64 * sx * active_scale).round() as u32).max(1);
                let th = ((tmpl.height() as f64 * sy * active_scale).round() as u32).max(1);
                if tw > strip.width() || th > strip.height() { return None; }
                let scaled = image::imageops::resize(tmpl, tw, th, image::imageops::FilterType::Lanczos3);
                precompute_template(&scaled)
            }).collect();
            if scaled_templates.is_empty() {
                println!("MATCH FAILED err=no usable scaled templates");
                std::process::exit(6);
            }

            // ── NCC at the 7 anchors with the app's micro-scan (ocr.rs ~1145-1196) ──
            let strip_cy = (strip.height() / 2) as i32;
            let mut slot_scores = [0.0f32; 7];
            for (i, &cx_1080p) in CENTERS_1080P.iter().enumerate() {
                let scaled_cx = 960.0 + (cx_1080p as f64 - 960.0) * active_scale;
                let abs_x = (scaled_cx * sx).round() as i32;
                let strip_cx = abs_x - strip_x as i32;
                let mut best_slot_score = 0.0f32;
                for dy in -2..=2 {
                    for dx in -5..=5 {
                        for t in scaled_templates.iter() {
                            let score = ncc_at(&strip, t, strip_cx + dx, strip_cy + dy);
                            if score > best_slot_score { best_slot_score = score; }
                        }
                    }
                }
                slot_scores[i] = best_slot_score;
            }

            // ── Config scoring and deduction (ocr.rs ~1199-1236) ──
            let min_score = if active_scale <= 0.65 { 0.65 } else if active_scale <= 0.85 { 0.72 } else { 0.80 };
            let (_s4, valid4) = score_config(&slot_scores, CONFIG_4, min_score);
            let (_s3, valid3) = score_config(&slot_scores, CONFIG_3, min_score);
            let (_s2, valid2) = score_config(&slot_scores, CONFIG_2, min_score);
            const NEAR_MISS_FLOOR: f32 = 0.30;
            let config4_near_miss = valid4 == 3
                && CONFIG_4.iter().all(|&i| slot_scores[i] >= NEAR_MISS_FLOOR);
            let slots = if valid4 == 4 { 4 }
                else if config4_near_miss { -1 } // the app would keep polling; report as "no result"
                else if valid3 == 3 { 3 }
                else if valid2 == 2 { 2 }
                else { 0 };
            println!(
                "SCORES @[595={:.3} 717={:.3} 838={:.3} 960={:.3} 1080={:.3} 1202={:.3} 1323={:.3}] min_score={:.2} sx={:.2} sy={:.2} scale={:.2} mode={} match_ms={}",
                slot_scores[0], slot_scores[1], slot_scores[2], slot_scores[3],
                slot_scores[4], slot_scores[5], slot_scores[6], min_score, sx, sy, active_scale,
                if precropped { "strip" } else { "full" },
                match_start.elapsed().as_millis()
            );
            println!(
                "MATCH method=app_icon_scan (NCC anchor scan ported verbatim from src-tauri/src/ocr.rs) slots={} scores_min={:.3} size={}x{}",
                slots,
                slot_scores.iter().cloned().fold(f32::INFINITY, f32::min),
                img.width(), img.height()
            );
            if slots > 0 { std::process::exit(0); } else { std::process::exit(3); }
        }
        other => {
            println!("RESULT unknown command '{other}' (use monitor|window|strip|match)");
            std::process::exit(2);
        }
    }
}
