//! Create independent authored projects from a locally installed fighting recipe.
use super::{forge, home, inspect, json, resolve, Project, BUILD, NOMINAL};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::BTreeSet, fs, io::Write, path::Path};

const DONOR: &str = "SMS_projects/master_of_fighters";
const RECIPE: &str = "out/diagnostics/alis_guardioes_g6/chapter.json";
const RECORD: &str = "out/candidates/alis_guardioes_g6e/build_record.json";
const ROUND: &str = "src/duel_mirror_round.inc";
const TAG: &str = "smsforge.fighting.g6e/v1";
const P1: &str = "RDS_P1_START_X";
const P2: &str = "RDS_P2_START_X";

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub struct Positions {
    p1: u8,
    p2: u8,
}

impl Positions {
    fn validate(self) -> Result<Self, String> {
        if self.p1 < 43 || self.p2 > 212 || self.p2.saturating_sub(self.p1) < 24 {
            return Err("Use X entre 43 e 212 e deixe 24 pixels entre os lutadores.".into());
        }
        Ok(self)
    }
}

pub(super) fn positions(manifest: &Value) -> Result<Option<Positions>, String> {
    if manifest["retrodev"]["template"] != TAG {
        return Ok(None);
    }
    let defs = &manifest["toolchain"]["defines"];
    let x = |key: &str| {
        defs[key]
            .as_u64()
            .and_then(|v| u8::try_from(v).ok())
            .ok_or_else(|| format!("Posição inválida em {key}."))
    };
    Ok(Some(
        Positions {
            p1: x(P1)?,
            p2: x(P2)?,
        }
        .validate()?,
    ))
}

fn write_manifest(path: &Path, value: &Value) -> Result<(), String> {
    // Exclusive per-project writer across Studio instances. Rename publishes the whole JSON.
    let temp = path.with_file_name(format!(".project-{}.tmp", std::process::id()));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(|e| e.to_string())?;
    let result = (|| -> std::io::Result<()> {
        serde_json::to_writer_pretty(&mut file, value)?;
        file.write_all(b"\n")?;
        file.sync_all()?;
        fs::rename(&temp, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result.map_err(|e| e.to_string())
}

// The receipt lists dependencies at the time the donor cartridge was built.
// The current game can have new translation units or local includes.
fn add_sources(source: &Path, relative: &Path, paths: &mut BTreeSet<String>) -> Result<(), String> {
    let directory = resolve(source, relative)?;
    for entry in fs::read_dir(directory).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let file_type = entry.file_type().map_err(|e| e.to_string())?;
        let child = relative.join(entry.file_name());
        if file_type.is_dir() {
            add_sources(source, &child, paths)?;
        } else if matches!(
            child.extension().and_then(|s| s.to_str()),
            Some("c" | "h" | "inc" | "asm" | "s")
        ) {
            paths.insert(child.to_str().ok_or("Nome de fonte inválido.")?.to_owned());
        }
    }
    Ok(())
}

fn materialize(source: &Path, root: &Path, name: &str) -> Result<(), String> {
    let mut manifest = json(&resolve(source, Path::new(RECIPE))?)?;
    let rec = json(&resolve(source, Path::new(RECORD))?)?;
    if manifest["name"] != "master_of_fighters"
        || manifest["specialization"] != "fighting"
        || rec["schema"] != "smsforge.candidate_build/v1"
        || rec["project"] != manifest["name"]
        || rec["input_sha256"].get(RECIPE).is_none()
    {
        return Err("A receita de luta G6e e seu recibo são necessários no SMSForge.".into());
    }
    let mut paths = BTreeSet::new();
    for section in ["input_sha256", "pre_gate_input_sha256"] {
        for rel in rec[section]
            .as_object()
            .ok_or("Recibo de entradas inválido.")?
            .keys()
        {
            if rel.starts_with("../") || [NOMINAL, RECIPE].contains(&rel.as_str()) {
                continue;
            }
            if !["src/", "inc/", "out/diagnostics/", "res/", "data/", "doc/"]
                .iter()
                .any(|p| rel.starts_with(p))
            {
                return Err(format!("Entrada inesperada no recibo: {rel}"));
            }
            paths.insert(rel.clone());
        }
    }
    paths.retain(|p| !p.starts_with("src/") && !p.starts_with("inc/"));
    for dir in ["src", "inc"] {
        add_sources(source, Path::new(dir), &mut paths)?;
    }
    let mut total = 0u64;
    for rel in paths {
        let from = resolve(source, Path::new(&rel))?;
        total = total.saturating_add(fs::metadata(&from).map_err(|e| e.to_string())?.len());
        if total > 32 * 1024 * 1024 {
            return Err("Entradas do modelo excedem 32 MiB.".into());
        }
        let to = root.join(rel);
        fs::create_dir_all(to.parent().ok_or("Destino inválido.")?).map_err(|e| e.to_string())?;
        fs::copy(from, to).map_err(|e| e.to_string())?;
    }
    let file = root.join(ROUND);
    let code = fs::read_to_string(&file).map_err(|e| e.to_string())?;
    let anchor = "MOF_DUEL_ALIS, MOF_DUEL_ALIS, 111, 144,";
    if code.matches(anchor).count() != 1 {
        return Err("A inicialização do duelo mudou no doador e precisa de revisão.".into());
    }
    fs::write(
        file,
        code.replace(
            anchor,
            "MOF_DUEL_ALIS, MOF_DUEL_ALIS, RDS_P1_START_X, RDS_P2_START_X,",
        ),
    )
    .map_err(|e| e.to_string())?;
    let meta = root.join(".mddev");
    fs::create_dir(&meta).map_err(|e| e.to_string())?;
    super::preview::generate(source, &meta)?;
    manifest["name"] = json!(name);
    manifest["retrodev"] = json!({"template":TAG,"source_recipe":RECIPE});
    manifest["toolchain"]["defines"][P1] = json!(111);
    manifest["toolchain"]["defines"][P2] = json!(144);
    write_manifest(&root.join(NOMINAL), &manifest)
}

fn create(parent: Option<String>, name: String) -> Result<Project, String> {
    let name = name.trim();
    if name.is_empty()
        || name.len() > 64
        || !name
            .chars()
            .all(|c| c.is_alphanumeric() || " _-".contains(c))
    {
        return Err(
            "Use um nome de até 64 bytes, com letras, números, espaços, hífen ou sublinhado."
                .into(),
        );
    }
    let source = resolve(&forge()?, Path::new(DONOR))?;
    let parent = match parent {
        Some(path) => Path::new(&path).canonicalize().map_err(|e| e.to_string())?,
        None => {
            let path = home()?.join("RetroDevStudio-work/projects");
            fs::create_dir_all(&path).map_err(|e| e.to_string())?;
            path.canonicalize().map_err(|e| e.to_string())?
        }
    };
    if parent.starts_with(&source) {
        return Err("Escolha uma pasta fora do projeto original.".into());
    }
    let root = parent.join(name);
    fs::create_dir(&root).map_err(|e| format!("Não foi possível criar {}: {e}", root.display()))?;
    if let Err(e) = materialize(&source, &root, name) {
        let _ = fs::remove_dir_all(&root);
        return Err(e);
    }
    inspect(&root)
}

#[tauri::command]
pub async fn smsforge_create_fighter(
    parent: Option<String>,
    name: String,
) -> Result<Project, String> {
    tauri::async_runtime::spawn_blocking(move || create(parent, name))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn smsforge_save_arena(
    directory: String,
    previous: Positions,
    next: Positions,
) -> Result<(), String> {
    let _guard = BUILD
        .try_lock()
        .map_err(|_| "Aguarde o fim da operação atual.")?;
    let root = Path::new(&directory)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let file = resolve(&root, Path::new(NOMINAL))?;
    // A Linux flock releases on process exit, including crashes.
    let lock = fs::OpenOptions::new()
        .read(true)
        .open(file.parent().ok_or("Pasta do projeto ausente.")?)
        .map_err(|e| e.to_string())?;
    lock.try_lock()
        .map_err(|_| "Outro Studio está salvando esta arena.")?;
    let mut manifest = json(&file)?;
    if positions(&manifest)? != Some(previous) {
        return Err("A arena mudou no disco. Reabra o projeto antes de editar.".into());
    }
    next.validate()?;
    manifest["toolchain"]["defines"][P1] = json!(next.p1);
    manifest["toolchain"]["defines"][P2] = json!(next.p2);
    write_manifest(&file, &manifest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arena_uses_compiler_defines_and_preserves_the_game_gap() {
        let mut data = json!({"retrodev":{"template":TAG},"toolchain":{"defines":{P1:43,P2:212}}});
        assert_eq!(
            positions(&data).unwrap(),
            Some(Positions { p1: 43, p2: 212 })
        );
        data["toolchain"]["defines"][P2] = json!(66);
        assert!(positions(&data).is_err());
        assert!(positions(&json!({})).unwrap().is_none());
    }
}
