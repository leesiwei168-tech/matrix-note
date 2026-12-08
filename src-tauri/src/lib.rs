use std::fs;
use std::path::{Path, PathBuf};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

fn normalize_target_path(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() >= 2
        && ((trimmed.starts_with('"') && trimmed.ends_with('"'))
            || (trimmed.starts_with('\'') && trimmed.ends_with('\'')))
    {
        trimmed[1..trimmed.len() - 1].trim().to_string()
    } else {
        trimmed.to_string()
    }
}

fn resolve_json_file_path(raw_path: &str) -> PathBuf {
    let clean = normalize_target_path(raw_path);
    let p = PathBuf::from(&clean);
    if p.is_dir() {
        return p.join("matrix-note-data.json");
    }
    let ext_is_json = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("json"))
        .unwrap_or(false);
    if ext_is_json {
        p
    } else {
        p.join("matrix-note-data.json")
    }
}

#[tauri::command]
fn open_hook_target(
    app: tauri::AppHandle,
    hook_type: String,
    target: String,
) -> Result<(), String> {
    let clean = normalize_target_path(&target);
    if clean.is_empty() {
        return Err("目标路径或链接为空".to_string());
    }

    match hook_type.as_str() {
        "local" => app
            .opener()
            .open_path(&clean, None::<&str>)
            .map_err(|e| format!("无法打开本地路径 ({}): {}", clean, e)),
        "web" => {
            let url = if clean.starts_with("http://") || clean.starts_with("https://") {
                clean
            } else {
                format!("https://{}", clean)
            };
            app.opener()
                .open_url(&url, None::<&str>)
                .map_err(|e| format!("无法打开网址 ({}): {}", url, e))
        }
        _ => {
            // URL Scheme such as mailto:, obsidian://, notion://, vscode://, ms-clock:
            app.opener()
                .open_url(&clean, None::<&str>)
                .map_err(|e| format!("无法唤起协议 ({}): {}", clean, e))
        }
    }
}

#[tauri::command]
fn read_local_data_file(path: String) -> Result<Option<String>, String> {
    if path.trim().is_empty() {
        return Ok(None);
    }
    let file_path = resolve_json_file_path(&path);
    if !Path::new(&file_path).exists() {
        return Ok(None);
    }
    fs::read_to_string(&file_path)
        .map(Some)
        .map_err(|e| format!("读取本地 JSON 失败 ({}): {}", file_path.display(), e))
}

#[tauri::command]
fn write_local_data_file(path: String, content: String) -> Result<String, String> {
    if path.trim().is_empty() {
        return Err("未指定本地存储路径".to_string());
    }
    let file_path = resolve_json_file_path(&path);
    if let Some(parent) = file_path.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("创建文件夹失败 ({}): {}", parent.display(), e))?;
        }
    }
    fs::write(&file_path, content.as_bytes())
        .map_err(|e| format!("写入本地 JSON 失败 ({}): {}", file_path.display(), e))?;
    Ok(file_path.to_string_lossy().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init());

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_global_shortcut::Builder::new().build());

    builder
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_hook_target,
            read_local_data_file,
            write_local_data_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
