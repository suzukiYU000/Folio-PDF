// The webview receives random handles, never an API for arbitrary filesystem paths.
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::File,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{ipc::Response, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use uuid::Uuid;

type Result<T> = std::result::Result<T, String>;
const READ_ERROR: &str = "ファイルを開けません。場所と読み取り権限を確認してください。";
const SAVE_ERROR: &str = "保存できません。保存先の権限と空き容量を確認してください。";
const CHANGED: &str = "元のファイルが外部で変更または移動されました。「名前を付けてPDFを保存」で別の場所に保存してください。";
const LIMIT: u64 = 400 * 1024 * 1024;

#[derive(Clone, Serialize)]
pub struct Document {
    id: String,
    name: String,
    mime: String,
}

#[derive(Clone)]
struct Target {
    file: PathBuf,
    digest: Option<[u8; 32]>,
    saved: bool,
}

#[derive(Default)]
pub struct Files {
    pending: Vec<PathBuf>,
    handles: HashMap<String, Target>,
    ticket: Option<(String, Target)>,
}

pub type Library = Mutex<Files>;

fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn mime(path: &Path, images: bool) -> Option<&'static str> {
    match extension(path).as_str() {
        "pdf" => Some("application/pdf"),
        "folio" => Some("application/octet-stream"),
        "png" if images => Some("image/png"),
        "jpg" | "jpeg" if images => Some("image/jpeg"),
        "webp" if images => Some("image/webp"),
        _ => None,
    }
}

fn document(path: &Path, id: String) -> Document {
    Document {
        id,
        name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        mime: mime(path, true).unwrap_or("application/zip").into(),
    }
}

impl Files {
    pub fn enqueue(&mut self, paths: impl IntoIterator<Item = PathBuf>, images: bool) -> bool {
        let before = self.pending.len();
        for path in paths {
            if path.is_absolute() && mime(&path, images).is_some() && !self.pending.contains(&path)
            {
                self.pending.push(path);
            }
        }
        self.pending.len() != before
    }

    fn offer(&mut self, paths: Vec<PathBuf>) -> Vec<Document> {
        paths
            .into_iter()
            .filter(|p| mime(p, true).is_some())
            .map(|file| {
                let info = document(&file, Uuid::new_v4().to_string());
                self.handles.insert(
                    info.id.clone(),
                    Target {
                        file,
                        digest: None,
                        saved: false,
                    },
                );
                info
            })
            .collect()
    }
}

#[tauri::command]
pub fn take_documents(files: State<Library>) -> Vec<Document> {
    let mut files = files.lock().unwrap();
    let paths = std::mem::take(&mut files.pending);
    files.offer(paths)
}

#[tauri::command]
pub async fn pick_documents(
    window: WebviewWindow,
    files: State<'_, Library>,
    insert: bool,
) -> Result<Vec<Document>> {
    let paths = tauri::async_runtime::spawn_blocking(move || {
        let dialog = window.dialog().file().set_parent(&window);
        if insert {
            dialog
                .set_title("PDFを挿入")
                .add_filter("PDF", &["pdf"])
                .blocking_pick_file()
                .into_iter()
                .collect()
        } else {
            dialog
                .set_title("文書を開く")
                .add_filter("PDF・Folio", &["pdf", "folio"])
                .blocking_pick_files()
                .unwrap_or_default()
        }
    })
    .await
    .map_err(|_| READ_ERROR)?;
    let paths = paths
        .into_iter()
        .map(|p| p.into_path().map_err(|_| READ_ERROR))
        .collect::<std::result::Result<Vec<_>, _>>()?;
    if paths
        .iter()
        .any(|p| mime(p, false).is_none() || insert && extension(p) != "pdf")
    {
        return Err("PDFまたはFolioの編集用ファイルを選択してください。".into());
    }
    Ok(files.lock().unwrap().offer(paths))
}

fn read_file(path: &Path) -> Result<Vec<u8>> {
    if !path.is_file() {
        return Err(READ_ERROR.into());
    }
    let file = File::open(path).map_err(|_| READ_ERROR)?;
    let mut data = Vec::new();
    file.take(LIMIT + 1)
        .read_to_end(&mut data)
        .map_err(|_| READ_ERROR)?;
    if data.len() as u64 > LIMIT {
        return Err("400 MB以下のファイルを選択してください。".into());
    }
    Ok(data)
}

#[tauri::command]
pub async fn read_document(files: State<'_, Library>, id: String) -> Result<Response> {
    let file = files
        .lock()
        .unwrap()
        .handles
        .get(&id)
        .ok_or(READ_ERROR)?
        .file
        .clone();
    let (bytes, digest) = tauri::async_runtime::spawn_blocking(move || {
        let bytes = read_file(&file)?;
        let hash = Sha256::digest(&bytes).into();
        Ok::<_, String>((bytes, hash))
    })
    .await
    .map_err(|_| READ_ERROR)??;
    files
        .lock()
        .unwrap()
        .handles
        .get_mut(&id)
        .ok_or(READ_ERROR)?
        .digest = Some(digest);
    Ok(Response::new(bytes))
}

// Refuse symbolic links, directories and files that changed since the editor read them.
fn fingerprint(path: &Path) -> Result<Option<[u8; 32]>> {
    match path.symlink_metadata() {
        Ok(meta) if meta.is_file() && meta.len() <= LIMIT => {
            let mut src = File::open(path).map_err(|_| SAVE_ERROR)?;
            let mut hash = Sha256::new();
            std::io::copy(&mut src, &mut hash).map_err(|_| SAVE_ERROR)?;
            Ok(Some(hash.finalize().into()))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        _ => Err("保存先が通常のファイルではないか、大きすぎます。別名で保存してください。".into()),
    }
}

fn suggested(name: &str) -> Result<String> {
    let ext = extension(Path::new(name));
    if !matches!(ext.as_str(), "pdf" | "folio" | "zip") {
        return Err(SAVE_ERROR.into());
    }
    let clean: String = name
        .chars()
        .map(|c| {
            if "\\/:*?\"<>|".contains(c) || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    Ok(clean.trim_start_matches(['.', ' ']).to_owned())
}

fn target_dialog(
    window: WebviewWindow,
    name: String,
    target: Option<Target>,
) -> Result<Option<Target>> {
    let name = suggested(&name)?;
    let ext = extension(Path::new(&name));
    if let Some(target) = target {
        if ext == "zip" || target.digest.is_none() || ext != extension(&target.file) {
            return Err(SAVE_ERROR.into());
        }
        if fingerprint(&target.file)? != target.digest {
            return Err(CHANGED.into());
        }
        if !target.saved {
            let message = format!(
                "「{}」を編集後の内容で置き換えます。元のファイルを残す場合はキャンセルし、別名で保存してください。",
                target.file.file_name().unwrap_or_default().to_string_lossy()
            );
            let confirm = window
                .dialog()
                .message(message)
                .parent(&window)
                .title("元のファイルに上書きしますか？")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    "上書き保存".into(),
                    "キャンセル".into(),
                ));
            if !confirm.blocking_show() {
                return Ok(None);
            }
        }
        return Ok(Some(target));
    }
    let Some(selection) = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("名前を付けて保存")
        .add_filter(ext.to_ascii_uppercase(), &[&ext])
        .set_file_name(name)
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let mut file = selection.into_path().map_err(|_| SAVE_ERROR)?;
    let appended = file.extension().is_none();
    if appended {
        file.set_extension(&ext);
    }
    if extension(&file) != ext {
        return Err(format!("ファイル名の末尾には .{ext} を指定してください。"));
    }
    let digest = fingerprint(&file)?;
    // Native Save As confirms the path the user picked, not an appended extension.
    if appended && digest.is_some() {
        return Err("同名のファイルがあります。拡張子を含めて保存先を確認してください。".into());
    }
    Ok(Some(Target {
        file,
        digest,
        saved: true,
    }))
}

#[tauri::command]
pub async fn prepare_save(
    window: WebviewWindow,
    files: State<'_, Library>,
    name: String,
    id: Option<String>,
    new_only: bool,
) -> Result<Option<String>> {
    let target = match id {
        Some(id) => Some(
            files
                .lock()
                .unwrap()
                .handles
                .get(&id)
                .cloned()
                .ok_or(CHANGED)?,
        ),
        None => None,
    };
    let selected =
        tauri::async_runtime::spawn_blocking(move || target_dialog(window, name, target))
            .await
            .map_err(|_| SAVE_ERROR)??;
    let Some(target) = selected else {
        return Ok(None);
    };
    if new_only && target.digest.is_some() {
        return Err("Codex からの保存には、新しいファイル名を選んでください。".into());
    }
    let ticket = Uuid::new_v4().to_string();
    files.lock().unwrap().ticket = Some((ticket.clone(), target));
    Ok(Some(ticket))
}

fn replace(target: &mut Target, bytes: &[u8]) -> Result<()> {
    if bytes.is_empty() || bytes.len() as u64 > LIMIT {
        return Err("保存データが空か、400 MBを超えています。".into());
    }
    let path = &target.file;
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or(SAVE_ERROR)?)
        .map_err(|_| SAVE_ERROR)?;
    if target.digest.is_some() {
        let permissions = path.symlink_metadata().map_err(|_| CHANGED)?.permissions();
        if permissions.readonly() {
            return Err("読み取り専用です。別名で保存してください。".into());
        }
        temp.as_file()
            .set_permissions(permissions)
            .map_err(|_| SAVE_ERROR)?;
    }
    temp.write_all(bytes).map_err(|_| SAVE_ERROR)?;
    temp.as_file().sync_all().map_err(|_| SAVE_ERROR)?;
    if fingerprint(path)? != target.digest {
        return Err(CHANGED.into());
    }
    if target.digest.is_some() {
        temp.persist(path)
    } else {
        temp.persist_noclobber(path)
    }
    .map_err(|_| SAVE_ERROR)?;
    target.saved = true;
    target.digest = Some(Sha256::digest(bytes).into());
    Ok(())
}

#[tauri::command]
pub async fn write_document(
    files: State<'_, Library>,
    request: tauri::ipc::Request<'_>,
) -> Result<Document> {
    let key = request
        .headers()
        .get("x-folio-ticket")
        .and_then(|s| s.to_str().ok())
        .ok_or(SAVE_ERROR)?;
    let mut target = {
        let mut files = files.lock().unwrap();
        if files.ticket.as_ref().map(|x| x.0.as_str()) != Some(key) {
            return Err(SAVE_ERROR.into());
        }
        files.ticket.take().unwrap().1
    };
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err(SAVE_ERROR.into());
    };
    let bytes = data.clone();
    let target = tauri::async_runtime::spawn_blocking(move || {
        replace(&mut target, &bytes)?;
        Ok::<_, String>(target)
    })
    .await
    .map_err(|_| SAVE_ERROR)??;
    let info = document(&target.file, Uuid::new_v4().to_string());
    files
        .lock()
        .unwrap()
        .handles
        .insert(info.id.clone(), target);
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn changes_are_never_overwritten() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("稿.pdf");
        let mut target = Target {
            file: file.clone(),
            digest: None,
            saved: false,
        };
        replace(&mut target, b"before").unwrap();
        replace(&mut target, b"after").unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"after");
        fs::write(&file, b"other").unwrap();
        assert!(replace(&mut target, b"wrong").is_err());
        assert_eq!(fs::read(&file).unwrap(), b"other");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
    #[test]
    fn only_supported_documents_are_queued() {
        let mut files = Files::default();
        let root = std::env::temp_dir();
        files.enqueue(
            [
                "first.PDF",
                "second.folio",
                "third.exe",
                "first.PDF",
                "image.jpg",
            ]
            .map(|p| root.join(p)),
            false,
        );
        assert_eq!(files.pending.len(), 2);
        assert_eq!(suggested("../foo.pdf").unwrap(), "_foo.pdf");
        assert!(suggested("foo.exe").is_err());
    }
    #[test]
    fn reject_collisions_and_empty_data() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("existing.pdf");
        fs::write(&file, b"original").unwrap();
        let mut target = Target {
            file: file.clone(),
            digest: None,
            saved: false,
        };
        assert!(replace(&mut target, b"collision").is_err());
        target.digest = fingerprint(&file).unwrap();
        assert!(replace(&mut target, b"").is_err());
        assert_eq!(fs::read(&file).unwrap(), b"original");
    }
    #[cfg(unix)]
    #[test]
    fn no_overwrite_through_links() {
        let dir = tempfile::tempdir().unwrap();
        let link = dir.path().join("link.pdf");
        std::os::unix::fs::symlink(dir.path().join("new.pdf"), &link).unwrap();
        assert!(fingerprint(&link).is_err());
    }
}
