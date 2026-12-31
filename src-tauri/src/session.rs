// One transaction covers the window, all changed books and their inputs.
use rusqlite::{params, Connection};
use serde::Deserialize;
use std::path::PathBuf;
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Manager,
};

const ERROR: &str = "復元用データを開けません。ディスクの空き容量と権限を確認してください。";
type Result<T> = std::result::Result<T, &'static str>;

fn connect(dir: PathBuf) -> Result<Connection> {
    if !dir.exists() {
        let mut builder = std::fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.recursive(true).create(&dir).map_err(|_| ERROR)?;
    }
    let db = Connection::open(dir.join("workspace.sqlite3")).map_err(|_| ERROR)?;
    db.execute_batch(
        "PRAGMA secure_delete=ON;
        CREATE TABLE IF NOT EXISTS workspace (name TEXT PRIMARY KEY, content BLOB NOT NULL);",
    )
    .map_err(|_| ERROR)?;
    Ok(db)
}

fn valid(name: &str) -> bool {
    name == "window"
        || (name.len() < 120
            && ["book:", "font:", "pdf:"]
                .iter()
                .any(|prefix| name.starts_with(prefix))
            && name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b':')))
}

#[derive(Deserialize)]
struct Patch {
    clear: bool,
    entries: Vec<(String, Option<usize>)>,
}

fn apply(db: &mut Connection, packet: &[u8]) -> Result<()> {
    let len = u32::from_be_bytes(
        packet
            .get(..4)
            .ok_or(ERROR)?
            .try_into()
            .map_err(|_| ERROR)?,
    ) as usize;
    let header = packet.get(4..4 + len).ok_or(ERROR)?;
    let patch: Patch = serde_json::from_slice(header).map_err(|_| ERROR)?;
    let mut rest = &packet[4 + len..];
    let tx = db.transaction().map_err(|_| ERROR)?;
    if patch.clear {
        tx.execute("DELETE FROM workspace", []).map_err(|_| ERROR)?;
    }
    for (key, length) in patch.entries {
        if !valid(&key) {
            return Err(ERROR);
        }
        if let Some(n) = length {
            let data = rest.get(..n).ok_or(ERROR)?;
            rest = &rest[n..];
            tx.execute(
                "INSERT OR REPLACE INTO workspace(name,content) VALUES(?1,?2)",
                params![key, data],
            )
            .map_err(|_| ERROR)?;
        } else {
            tx.execute("DELETE FROM workspace WHERE name=?1", [key])
                .map_err(|_| ERROR)?;
        }
    }
    if !rest.is_empty() {
        return Err(ERROR);
    }
    tx.commit().map_err(|_| ERROR)
}

async fn database<T: Send + 'static>(
    app: AppHandle,
    run: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
) -> Result<T> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| ERROR)?
        .join("recovery");
    tauri::async_runtime::spawn_blocking(move || run(&mut connect(dir)?))
        .await
        .map_err(|_| ERROR)?
}
#[tauri::command]
pub async fn session_keys(app: AppHandle) -> Result<Vec<String>> {
    database(app, |db| {
        let mut statement = db
            .prepare("SELECT name FROM workspace")
            .map_err(|_| ERROR)?;
        let rows = statement
            .query_map([], |row| row.get(0))
            .map_err(|_| ERROR)?;
        rows.collect::<rusqlite::Result<_>>().map_err(|_| ERROR)
    })
    .await
}

#[tauri::command]
pub async fn session_read(app: AppHandle, key: String) -> Result<Response> {
    if !valid(&key) {
        return Err(ERROR);
    }
    database(app, move |db| {
        let data: Vec<u8> = db
            .query_row(
                "SELECT content FROM workspace WHERE name=?1",
                [key],
                |row| row.get(0),
            )
            .map_err(|_| ERROR)?;
        Ok(Response::new(data))
    })
    .await
}

#[tauri::command]
pub async fn session_write(app: AppHandle, request: Request<'_>) -> Result<()> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err(ERROR);
    };
    let packet = data.clone();
    database(app, move |db| apply(db, &packet)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    fn packet(header: &str, bytes: &[u8]) -> Vec<u8> {
        [
            ((header.len() as u32).to_be_bytes()).as_slice(),
            header.as_bytes(),
            bytes,
        ]
        .concat()
    }
    #[test]
    fn durable_updates_and_reset() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("recovery");
        let mut db = connect(path.clone()).unwrap();
        apply(
            &mut db,
            &packet(
                r#"{"clear":true,"entries":[["window",1],["pdf:x",3]]}"#,
                b"1abc",
            ),
        )
        .unwrap();
        drop(db);
        let mut db = connect(path).unwrap();
        apply(
            &mut db,
            &packet(r#"{"clear":false,"entries":[["window",1]]}"#, b"2"),
        )
        .unwrap();
        let bytes: Vec<u8> = db
            .query_row(
                "SELECT content FROM workspace WHERE name='pdf:x'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(bytes, b"abc");
        apply(
            &mut db,
            &packet(r#"{"clear":true,"entries":[["window",4]]}"#, b"null"),
        )
        .unwrap();
        assert_eq!(
            db.query_row("SELECT count(*) FROM workspace", [], |r| r.get::<_, u32>(0))
                .unwrap(),
            1
        );
    }
    #[test]
    fn corrupt_writes_roll_back() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = connect(dir.path().into()).unwrap();
        let initial = packet(r#"{"clear":true,"entries":[["window",1]]}"#, b"1");
        apply(&mut db, &initial).unwrap();
        assert!(apply(&mut db, &initial[..initial.len() - 1]).is_err());
        assert!(apply(
            &mut db,
            &packet(r#"{"clear":true,"entries":[["../bad",0]]}"#, b"")
        )
        .is_err());
        assert_eq!(
            db.query_row("SELECT content FROM workspace", [], |r| r
                .get::<_, Vec<u8>>(0))
                .unwrap(),
            b"1"
        );
    }
}
