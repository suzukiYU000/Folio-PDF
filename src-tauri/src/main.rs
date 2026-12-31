#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bridge;
mod codex;
mod documents;
mod mcp;
mod session;

use documents::Library;
use std::path::PathBuf;
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, WebviewWindow, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

fn enqueue(app: &AppHandle, paths: impl IntoIterator<Item = PathBuf>, images: bool) {
    let added = app
        .state::<Library>()
        .lock()
        .unwrap()
        .enqueue(paths, images);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.set_focus();
        if added {
            let _ = win.emit("folio-open", ());
        }
    }
}

#[tauri::command]
async fn confirm_exit(window: WebviewWindow) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .message("保存されていない変更や入力内容が失われる可能性があります。")
            .title("Folio PDF を終了しますか？")
            .parent(&window)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "終了する".into(),
                "編集に戻る".into(),
            ))
            .blocking_show()
    })
    .await
    .unwrap_or(false)
}

fn main() {
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--mcp")) {
        if mcp::serve().is_err() {
            eprintln!("Folio MCP stopped.");
            std::process::exit(1);
        }
        return;
    }
    let files = Library::default();
    let cwd = std::env::current_dir().unwrap_or_default();
    files
        .lock()
        .unwrap()
        .enqueue(std::env::args_os().skip(1).map(|p| cwd.join(p)), false);
    tauri::Builder::default()
        .manage(files)
        .manage(bridge::Access::default())
        .manage(codex::Jobs::default())
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let cwd = PathBuf::from(cwd);
            enqueue(app, args.into_iter().skip(1).map(|p| cwd.join(p)), false);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("local-editor")
                .on_navigation(|_, url| {
                    matches!(
                        (url.scheme(), url.host_str()),
                        ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
                    ) && url.port().is_none()
                        && matches!(url.path(), "/" | "/index.html")
                })
                .build(),
        )
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                enqueue(window.app_handle(), paths.iter().cloned(), true);
            }
        })
        .invoke_handler(tauri::generate_handler![
            bridge::mcp_access,
            bridge::mcp_reply,
            documents::pick_documents,
            documents::read_document,
            documents::take_documents,
            documents::prepare_save,
            documents::write_document,
            session::session_keys,
            session::session_read,
            session::session_write,
            codex::propose,
            codex::cancel_proposal,
            confirm_exit
        ])
        .build(tauri::generate_context!())
        .expect("Folio PDF を起動できません。")
        .run(|app, event| {
            if matches!(&event, tauri::RunEvent::Exit) {
                app.state::<bridge::Access>().disconnect();
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                enqueue(
                    app,
                    urls.iter().filter_map(|u| u.to_file_path().ok()),
                    false,
                )
            }
        });
}
