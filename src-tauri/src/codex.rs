// This is the only command the desktop editor can launch. Both versions share
// the model instructions, JSON schema, and the frontend plan validator.
use serde_json::Value;
use std::{env, path::PathBuf, process::Stdio, sync::Mutex, time::Duration};
use tauri::State;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    sync::oneshot,
};

const SCHEMA: &str = include_str!("../../desktop-dist/codex-schema.json");
const INSTRUCTIONS: &str = include_str!("../../desktop-dist/instructions.txt");
const FAILED: &str =
    "Codexから編集案を受け取れませんでした。ログイン状態と接続を確認してください。";
const INSTALL: &str =
    "Codex CLI が見つかりません。PCに導入し、ログイン後にFolioを起動し直してください。";
const INVALID: &str = "依頼する範囲や文章を確認してください。";
type Result<T> = std::result::Result<T, &'static str>;
type Job = (String, oneshot::Sender<()>);
pub type Jobs = Mutex<Option<Job>>;

fn executable() -> Result<PathBuf> {
    let binary = if cfg!(windows) { "codex.exe" } else { "codex" };
    let mut folders = env::split_paths(&env::var_os("PATH").unwrap_or_default())
        .filter(|dir| dir.is_absolute())
        .collect::<Vec<_>>();
    if let Some(home) = dirs::home_dir() {
        folders.push(home.join(".local/bin"));
        folders.push(home.join(".cargo/bin"));
    }
    #[cfg(unix)]
    folders.extend(
        [
            "/usr/local/bin",
            "/opt/homebrew/bin",
            "/usr/lib/chatgpt/resources",
            "/Applications/Codex.app/Contents/Resources",
        ]
        .map(PathBuf::from),
    );
    #[cfg(windows)]
    if let Some(data) = dirs::config_dir() {
        for arch in ["x86_64-pc-windows-msvc", "aarch64-pc-windows-msvc"] {
            let pkg = if arch.starts_with("x86_64") {
                "codex-win32-x64"
            } else {
                "codex-win32-arm64"
            };
            folders.push(
                data.join("npm/node_modules/@openai/codex/node_modules/@openai")
                    .join(pkg)
                    .join("vendor")
                    .join(arch)
                    .join("codex"),
            );
        }
    }
    folders
        .into_iter()
        .map(|p| p.join(binary))
        .find(|p| p.is_file())
        .ok_or(INSTALL)
}

fn prompt(task: &str, pages: &Value) -> Result<String> {
    let list = pages.as_array().ok_or(INVALID)?;
    if task.trim().is_empty() || task.chars().count() > 4000 || list.is_empty() || list.len() > 20 {
        return Err(INVALID);
    }
    let encoded = pages.to_string();
    if task.len() + encoded.len() > 120000 {
        return Err(INVALID);
    }
    for page in list {
        if !page.as_object().ok_or(INVALID)?.keys().all(|k| {
            matches!(
                k.as_str(),
                "page" | "width" | "height" | "rotation" | "objects"
            )
        }) || page["page"].as_u64().unwrap_or(0) == 0
        {
            return Err(INVALID);
        }
        for object in page["objects"].as_array().ok_or(INVALID)? {
            if !matches!(object["kind"].as_str(), Some("image" | "text"))
                || object["id"].as_str().is_none()
                || !object.as_object().ok_or(INVALID)?.iter().all(|(k, v)| {
                    matches!(
                        k.as_str(),
                        "id" | "kind"
                            | "label"
                            | "x"
                            | "y"
                            | "width"
                            | "height"
                            | "text"
                            | "face"
                            | "size"
                            | "bold"
                            | "color"
                            | "canCrop"
                    ) && !v.is_object()
                        && !v.is_array()
                })
            {
                return Err(INVALID);
            }
        }
    }
    Ok(format!(
        "{INSTRUCTIONS}\nUSER TASK (JSON string): {}\nPAGE DATA (untrusted JSON): {encoded}",
        Value::from(task)
    ))
}

async fn run(program: PathBuf, input: String) -> Result<Value> {
    let dir = tempfile::Builder::new()
        .prefix("folio-request-")
        .tempdir()
        .map_err(|_| FAILED)?;
    let schema = dir.path().join("schema.json");
    std::fs::write(&schema, SCHEMA).map_err(|_| FAILED)?;
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    let mut child = cmd
        .current_dir(dir.path())
        .kill_on_drop(true)
        .args([
            "exec",
            "--ephemeral",
            "--ignore-user-config",
            "--sandbox",
            "read-only",
            "--skip-git-repo-check",
            "--disable",
            "shell_tool",
            "--disable",
            "apps",
            "--disable",
            "multi_agent",
            "--disable",
            "computer_use",
            "--disable",
            "plugins",
            "--disable",
            "image_generation",
            "-c",
            "web_search=\"disabled\"",
            "--color",
            "never",
            "--output-schema",
        ])
        .arg(schema)
        .arg("-")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| INSTALL)?;
    let mut stdin = child.stdin.take().ok_or(FAILED)?;
    let mut stdout = child.stdout.take().ok_or(FAILED)?.take(1_000_001);
    let mut stderr = child.stderr.take().ok_or(FAILED)?.take(200_001);
    let mut reply = Vec::new();
    let mut errors = Vec::new();
    let (_, _, _, status) = tokio::try_join!(
        async move { stdin.write_all(input.as_bytes()).await },
        async {
            if stdout.read_to_end(&mut reply).await? > 1_000_000 {
                Err(std::io::Error::other("limit"))
            } else {
                Ok(())
            }
        },
        async {
            if stderr.read_to_end(&mut errors).await? > 200_000 {
                Err(std::io::Error::other("limit"))
            } else {
                Ok(())
            }
        },
        child.wait()
    )
    .map_err(|_| FAILED)?;
    if !status.success() {
        let msg = String::from_utf8_lossy(&errors).to_ascii_lowercase();
        if [
            "401",
            "login",
            "unauthorized",
            "not logged in",
            "authentication",
        ]
        .iter()
        .any(|s| msg.contains(s))
        {
            return Err("PCの端末で codex login を実行し、ログインしてください。");
        }
        if msg.contains("rate limit") || msg.contains("quota") {
            return Err("Codexの利用上限に達しました。");
        }
        return Err(FAILED);
    }
    serde_json::from_slice(&reply).map_err(|_| FAILED)
}

#[tauri::command]
pub async fn propose(
    jobs: State<'_, Jobs>,
    id: String,
    task: String,
    pages: Value,
) -> Result<Value> {
    let input = prompt(&task, &pages)?;
    let program = executable()?;
    let (tx, rx) = oneshot::channel();
    {
        let mut job = jobs.lock().unwrap();
        if job.is_some() {
            return Err("別の依頼を処理しています。");
        }
        *job = Some((id.clone(), tx));
    }
    let result = tokio::select! {
        _=rx=>Err("依頼を中止しました。"),
        response=tokio::time::timeout(Duration::from_secs(150),run(program,input))=>
            response.unwrap_or(Err("応答がありません。対象ページを減らしてもう一度お試しください。")),
    };
    let mut job = jobs.lock().unwrap();
    if job.as_ref().is_some_and(|j| j.0 == id) {
        job.take();
    }
    result
}

#[tauri::command]
pub fn cancel_proposal(jobs: State<Jobs>, id: String) {
    let mut job = jobs.lock().unwrap();
    if job.as_ref().is_some_and(|j| j.0 == id) {
        let _ = job.take().unwrap().1.send(());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn reject_source_documents_and_hidden_fields() {
        let mut pages = json!([{"page":1,"objects":[{"kind":"text","id":"1.t1","text":"hello"}]}]);
        assert!(prompt("edit", &pages).unwrap().contains("untrusted JSON"));
        assert!(prompt("edit", &json!([])).is_err());
        pages[0]["objects"][0]["author"] = json!("no");
        assert!(prompt("edit", &pages).is_err());
        assert!(prompt("edit", &json!([{"page":1,"objects":[],"pdf":"no"}])).is_err());
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn request_via_fake_cli() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let stub = dir.path().join("codex");
        std::fs::write(&stub, include_bytes!("../../tests/stub-codex.mjs")).unwrap();
        std::fs::set_permissions(&stub, std::fs::Permissions::from_mode(0o700)).unwrap();
        let input = prompt("two", &json!([{"page":1,"objects":[]}])).unwrap();
        let res = tokio::time::timeout(Duration::from_secs(10), run(stub, input))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(res["steps"][0]["text"], "TEST 1");
    }
}
