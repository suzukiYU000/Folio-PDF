//! Per-connection IPC between the stdio process and the live editor. No TCP,
//! file operations on user documents, WebView evaluation or access to SQLite.
use interprocess::local_socket::{
    tokio::{prelude::*, Stream},
    ListenerOptions, Name,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::{
    fs,
    io::{self, Write},
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, State};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::oneshot,
    task::{JoinHandle, JoinSet},
    time::{timeout, Duration},
};
use uuid::Uuid;

const MAX_FRAME: usize = 192_000;
const SETUP_ERROR: &str = "Codex と接続できません。アプリの保存先とアクセス権を確認してください。";
type Pending = Arc<Mutex<Option<(String, oneshot::Sender<Answer>)>>>;
#[derive(Default)]
pub struct Access(Mutex<Option<Connection>>);

impl Access {
    pub fn disconnect(&self) {
        self.0.lock().unwrap().take();
    }
}

struct Connection {
    listener: JoinHandle<()>,
    file: PathBuf,
    pending: Pending,
}
impl Drop for Connection {
    fn drop(&mut self) {
        self.listener.abort();
        let _ = fs::remove_file(&self.file);
    }
}

#[derive(Deserialize, Serialize)]
pub struct Answer {
    pub ok: bool,
    pub data: Value,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Call {
    secret: String,
    name: String,
    args: Map<String, Value>,
}
#[derive(Deserialize, Serialize)]
struct Endpoint {
    channel: String,
    secret: String,
}
pub enum Failure {
    Offline,
    TooLarge,
    Unconfirmed,
}

fn directory() -> io::Result<PathBuf> {
    dirs::data_local_dir()
        .map(|base| base.join("io.github.suzukiyu000.folio").join("mcp"))
        .ok_or(io::ErrorKind::NotFound.into())
}

impl Endpoint {
    fn name(&self) -> io::Result<Name<'static>> {
        let id = Uuid::parse_str(&self.channel).map_err(|_| io::ErrorKind::InvalidData)?;
        #[cfg(unix)]
        {
            directory()?
                .join(format!("{}.sock", &id.simple().to_string()[..12]))
                .to_fs_name::<interprocess::local_socket::GenericFilePath>()
        }
        #[cfg(windows)]
        {
            format!("folio-{id}").to_ns_name::<interprocess::local_socket::GenericNamespaced>()
        }
    }
}

async fn receive<T: serde::de::DeserializeOwned>(socket: &mut Stream) -> io::Result<T> {
    let size = socket.read_u32().await? as usize;
    if size == 0 || size > MAX_FRAME {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut payload = vec![0; size];
    socket.read_exact(&mut payload).await?;
    Ok(serde_json::from_slice(&payload)?)
}

async fn send(socket: &mut Stream, bytes: &[u8]) -> io::Result<()> {
    if bytes.len() > MAX_FRAME {
        return Err(io::ErrorKind::InvalidData.into());
    }
    socket.write_u32(bytes.len() as u32).await?;
    socket.write_all(bytes).await?;
    socket.flush().await
}

pub async fn call(name: &str, args: Map<String, Value>) -> Result<Answer, Failure> {
    let file = directory()
        .map_err(|_| Failure::Offline)?
        .join("endpoint.json");
    let raw = fs::read(file).map_err(|_| Failure::Offline)?;
    let endpoint: Endpoint = serde_json::from_slice(&raw).map_err(|_| Failure::Offline)?;
    let address = endpoint.name().map_err(|_| Failure::Offline)?;
    let bytes = serde_json::to_vec(&Call {
        secret: endpoint.secret,
        name: name.into(),
        args,
    })
    .map_err(|_| Failure::TooLarge)?;
    if bytes.len() > MAX_FRAME {
        return Err(Failure::TooLarge);
    }
    let mut stream = Stream::connect(address)
        .await
        .map_err(|_| Failure::Offline)?;
    send(&mut stream, &bytes)
        .await
        .map_err(|_| Failure::Unconfirmed)?;
    receive(&mut stream).await.map_err(|_| Failure::Unconfirmed)
}

async fn handle(
    mut socket: Stream,
    endpoint: Arc<Endpoint>,
    pending: Pending,
    app: AppHandle,
    grant: String,
) -> io::Result<()> {
    let call: Call = timeout(Duration::from_secs(3), receive(&mut socket)).await??;
    if call.secret != endpoint.secret {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let id = Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel();
    let busy = {
        let mut slot = pending.lock().unwrap();
        if slot.is_some() {
            true
        } else {
            *slot = Some((id.clone(), tx));
            false
        }
    };
    let answer = if busy {
        Answer {
            ok: false,
            data: json!({"error":"Folio で先の操作が終わってから再試行してください。"}),
        }
    } else {
        let seconds = if call.name == "folio_save_as" {
            100
        } else {
            29
        };
        let payload = json!({"id":id,"grant":grant,"name":call.name,"args":call.args});
        let reply = if app.emit_to("main", "folio-mcp", payload).is_ok() {
            tokio::select! {
                result=rx=>result.ok(),
                _=socket.read_u8()=>None, // cancelled by the MCP client
                _=tokio::time::sleep(Duration::from_secs(seconds))=>None,
            }
        } else {
            None
        };
        {
            let mut slot = pending.lock().unwrap();
            if slot.as_ref().is_some_and(|(active, _)| *active == id) {
                slot.take();
            }
        }
        let Some(answer) = reply else {
            let _ = app.emit_to("main", "folio-mcp-cancel", id);
            return Ok(());
        };
        answer
    };
    send(&mut socket, &serde_json::to_vec(&answer)?).await
}

fn start(app: AppHandle, grant: String) -> io::Result<Connection> {
    let dir = directory()?;
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(true).create(&dir)?;
    let meta = dir.symlink_metadata()?;
    if !meta.is_dir() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o077 != 0 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    let endpoint = Arc::new(Endpoint {
        channel: Uuid::new_v4().to_string(),
        secret: Uuid::new_v4().to_string(),
    });
    let listener = ListenerOptions::new()
        .name(endpoint.name()?)
        .create_tokio()?;
    let file = dir.join("endpoint.json");
    let mut temp = tempfile::NamedTempFile::new_in(&dir)?;
    temp.write_all(&serde_json::to_vec(&*endpoint)?)?;
    temp.persist(&file)?;
    let pending = Pending::default();
    let replies = pending.clone();
    let listener = tokio::spawn(async move {
        let mut tasks = JoinSet::new();
        loop {
            tokio::select! {
                Some(_)=tasks.join_next(),if !tasks.is_empty()=>{},
                incoming=listener.accept(),if tasks.len()<8=>{
                    let Ok(socket)=incoming else {break};
                    tasks.spawn(handle(socket,endpoint.clone(),replies.clone(),app.clone(),grant.clone()));
                }
            }
        }
    });
    Ok(Connection {
        listener,
        file,
        pending,
    })
}

#[tauri::command]
pub async fn mcp_access(
    app: AppHandle,
    access: State<'_, Access>,
    grant: Option<String>,
) -> Result<(), &'static str> {
    if let Some(key) = grant {
        Uuid::parse_str(&key).map_err(|_| SETUP_ERROR)?;
        let mut current = access.0.lock().unwrap();
        current.take();
        *current = Some(start(app, key).map_err(|_| SETUP_ERROR)?);
    } else {
        access.disconnect();
    }
    Ok(())
}

#[tauri::command]
pub fn mcp_reply(access: State<Access>, id: String, ok: bool, data: Value) {
    let current = access.0.lock().unwrap();
    if let Some(conn) = current.as_ref() {
        let mut pending = conn.pending.lock().unwrap();
        if pending.as_ref().is_some_and(|(key, _)| *key == id) {
            if let Some((_, reply)) = pending.take() {
                let _ = reply.send(Answer { ok, data });
            }
        }
    }
}
