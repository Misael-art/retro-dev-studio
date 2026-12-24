//! Persistent, ROM-scoped save-state history for the embedded Libretro runtime.
//! Records are append-only: metadata edits create a new revision and snapshots
//! are never pruned by this module.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
#[cfg(unix)]
use std::fs::File;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

static TEMP_SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct EmulatorSaveIdentity {
    pub rom_sha256: String,
    pub rom_name: String,
    pub rom_size: u64,
    pub core_sha256: String,
    pub core_label: String,
    pub core_name: String,
    pub target: String,
}

impl EmulatorSaveIdentity {
    fn same_runtime(&self, other: &Self) -> bool {
        self.rom_sha256 == other.rom_sha256
            && self.core_sha256 == other.core_sha256
            && self.target == other.target
    }

    fn validate(&self) -> Result<(), String> {
        for (label, hash) in [("ROM", &self.rom_sha256), ("core", &self.core_sha256)] {
            if hash.len() != 64 || !hash.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                return Err(format!("Identidade SHA-256 da {label} inválida."));
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EmulatorSaveRecord {
    pub schema_version: u32,
    pub id: String,
    pub revision: u32,
    pub title: String,
    pub saved_at_ms: u128,
    pub frame_index: u64,
    pub state_size_bytes: u64,
    pub state_sha256: String,
    pub identity: EmulatorSaveIdentity,
    pub favorite: bool,
    pub tags: Vec<String>,
    pub note: String,
    #[serde(skip_serializing)]
    pub available: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct EmulatorSaveList {
    pub identity: EmulatorSaveIdentity,
    pub records: Vec<EmulatorSaveRecord>,
}

pub struct SaveMetadata<'a> {
    pub title: &'a str,
    pub note: &'a str,
    pub tags: &'a [String],
    pub favorite: bool,
}

pub fn list(root: &Path, identity: &EmulatorSaveIdentity) -> Result<EmulatorSaveList, String> {
    identity.validate()?;
    let directory = save_directory(root, identity);
    let mut latest: HashMap<String, EmulatorSaveRecord> = HashMap::new();
    let entries = match fs::read_dir(&directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(EmulatorSaveList {
                identity: identity.clone(),
                records: Vec::new(),
            });
        }
        Err(error) => return Err(format!("Não foi possível listar os salvamentos: {error}")),
    };

    for entry in entries {
        let entry =
            entry.map_err(|error| format!("Falha ao ler o histórico de salvamentos: {error}"))?;
        if !entry
            .file_type()
            .map_err(|error| error.to_string())?
            .is_file()
            || entry
                .path()
                .extension()
                .and_then(|extension| extension.to_str())
                != Some("json")
        {
            continue;
        }
        let Ok(bytes) = fs::read(entry.path()) else {
            continue;
        };
        let Ok(mut record) = serde_json::from_slice::<EmulatorSaveRecord>(&bytes) else {
            continue;
        };
        if record.schema_version != 1
            || !valid_id(&record.id)
            || !identity.same_runtime(&record.identity)
        {
            continue;
        }
        let replace = latest
            .get(&record.id)
            .is_none_or(|current| record.revision > current.revision);
        if replace {
            record.available = state_path(&directory, &record.id)
                .metadata()
                .map(|metadata| metadata.is_file() && metadata.len() == record.state_size_bytes)
                .unwrap_or(false);
            latest.insert(record.id.clone(), record);
        }
    }

    let mut records: Vec<_> = latest.into_values().collect();
    records.sort_by(|left, right| {
        right
            .favorite
            .cmp(&left.favorite)
            .then_with(|| right.saved_at_ms.cmp(&left.saved_at_ms))
    });
    Ok(EmulatorSaveList {
        identity: identity.clone(),
        records,
    })
}

pub fn save(
    root: &Path,
    identity: &EmulatorSaveIdentity,
    frame_index: u64,
    state: &[u8],
    metadata: SaveMetadata<'_>,
) -> Result<EmulatorSaveRecord, String> {
    identity.validate()?;
    if state.is_empty() {
        return Err("O core retornou um estado vazio; nenhum arquivo foi criado.".into());
    }
    let (title, note, tags) = normalize_metadata(metadata.title, metadata.note, metadata.tags)?;
    let directory = save_directory(root, identity);
    fs::create_dir_all(&directory)
        .map_err(|error| format!("Não foi possível preparar o histórico: {error}"))?;
    let id = new_id();
    let record = EmulatorSaveRecord {
        schema_version: 1,
        id: id.clone(),
        revision: 1,
        title,
        saved_at_ms: now_ms(),
        frame_index,
        state_size_bytes: state.len() as u64,
        state_sha256: crate::core::rom_mastering::sha256_hex(state),
        identity: identity.clone(),
        favorite: metadata.favorite,
        tags,
        note,
        available: true,
    };

    write_new_atomic(&state_path(&directory, &id), state)?;
    let metadata = serde_json::to_vec_pretty(&record).map_err(|error| error.to_string())?;
    if let Err(error) = write_new_atomic(&metadata_path(&directory, &id, 1), &metadata) {
        // Keep the state bytes for recovery; never remove data after a partial publication.
        return Err(format!(
            "Os bytes foram preservados, mas o índice não foi publicado: {error}"
        ));
    }
    Ok(record)
}

pub fn load(
    root: &Path,
    identity: &EmulatorSaveIdentity,
    id: &str,
) -> Result<(EmulatorSaveRecord, Vec<u8>), String> {
    identity.validate()?;
    if !valid_id(id) {
        return Err("Identificador de salvamento inválido.".into());
    }
    let directory = save_directory(root, identity);
    let record = list(root, identity)?
        .records
        .into_iter()
        .find(|record| record.id == id)
        .ok_or_else(|| "Esse salvamento não existe para a ROM e o core carregados.".to_string())?;
    if !record.available {
        return Err(
            "O arquivo de estado está ausente ou com tamanho diferente; nada foi carregado.".into(),
        );
    }
    let state = fs::read(state_path(&directory, id))
        .map_err(|error| format!("Não foi possível ler o estado: {error}"))?;
    if state.len() as u64 != record.state_size_bytes
        || crate::core::rom_mastering::sha256_hex(&state) != record.state_sha256
    {
        return Err("A verificação SHA-256 do salvamento falhou; nada foi carregado.".into());
    }
    Ok((record, state))
}

pub fn update_metadata(
    root: &Path,
    identity: &EmulatorSaveIdentity,
    id: &str,
    title: &str,
    note: &str,
    tags: &[String],
    favorite: bool,
) -> Result<EmulatorSaveRecord, String> {
    identity.validate()?;
    if !valid_id(id) {
        return Err("Identificador de salvamento inválido.".into());
    }
    let directory = save_directory(root, identity);
    let mut record = list(root, identity)?
        .records
        .into_iter()
        .find(|record| record.id == id)
        .ok_or_else(|| "Esse salvamento não existe para a ROM e o core carregados.".to_string())?;
    let (title, note, tags) = normalize_metadata(title, note, tags)?;
    record.revision = record
        .revision
        .checked_add(1)
        .ok_or("Limite de revisões atingido.")?;
    record.title = title;
    record.note = note;
    record.tags = tags;
    record.favorite = favorite;
    let path = metadata_path(&directory, id, record.revision);
    let bytes = serde_json::to_vec_pretty(&record).map_err(|error| error.to_string())?;
    write_new_atomic(&path, &bytes)?;
    Ok(record)
}

fn save_directory(root: &Path, identity: &EmulatorSaveIdentity) -> PathBuf {
    root.join(&identity.rom_sha256).join(&identity.core_sha256)
}

fn state_path(directory: &Path, id: &str) -> PathBuf {
    directory.join(format!("{id}.state"))
}

fn metadata_path(directory: &Path, id: &str, revision: u32) -> PathBuf {
    if revision == 1 {
        directory.join(format!("{id}.json"))
    } else {
        directory.join(format!("{id}.r{revision:06}.json"))
    }
}

fn valid_id(id: &str) -> bool {
    id.starts_with("save-")
        && id.len() <= 64
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

fn new_id() -> String {
    let sequence = TEMP_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    format!("save-{}-{}-{sequence}", now_ms(), std::process::id())
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

fn normalize_metadata(
    title: &str,
    note: &str,
    tags: &[String],
) -> Result<(String, String, Vec<String>), String> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 80 || title.chars().any(char::is_control) {
        return Err("O nome deve ter de 1 a 80 caracteres sem controles.".into());
    }
    let note = note.trim();
    if note.chars().count() > 500 || note.chars().any(|character| character == '\0') {
        return Err("A nota deve ter no máximo 500 caracteres.".into());
    }
    let mut normalized = Vec::new();
    for tag in tags {
        let tag = tag.trim();
        if tag.is_empty() {
            continue;
        }
        if tag.chars().count() > 32 || tag.chars().any(char::is_control) {
            return Err("Cada marcação deve ter até 32 caracteres sem controles.".into());
        }
        if !normalized
            .iter()
            .any(|existing: &String| existing.eq_ignore_ascii_case(tag))
        {
            normalized.push(tag.to_string());
        }
        if normalized.len() > 8 {
            return Err("Cada salvamento aceita no máximo 8 marcações.".into());
        }
    }
    Ok((title.to_string(), note.to_string(), normalized))
}

fn write_new_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("Destino sem pasta pai.")?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    if path.exists() {
        return Err(format!(
            "Destino já existe e foi preservado: {}",
            path.display()
        ));
    }
    let sequence = TEMP_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let temporary = parent.join(format!(
        ".tmp-{}-{}-{sequence}",
        std::process::id(),
        now_ms()
    ));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)
        .map_err(|error| format!("Não foi possível criar o arquivo temporário: {error}"))?;
    let result = (|| {
        file.write_all(bytes).map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| error.to_string())?;
        drop(file);
        fs::rename(&temporary, path).map_err(|error| error.to_string())?;
        #[cfg(unix)]
        File::open(parent)
            .and_then(|directory| directory.sync_all())
            .map_err(|error| error.to_string())?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result.map_err(|error: String| format!("Falha ao publicar {}: {error}", path.display()))
}
