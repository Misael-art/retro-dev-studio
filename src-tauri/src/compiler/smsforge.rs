//! External SMSForge projects retain their own source, manifest and compiler.
pub mod fighting;
pub(crate) mod preview;
use crate::core::rom_mastering::sha256_hex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

static BUILD: Mutex<()> = Mutex::new(());
const NOMINAL: &str = ".mddev/project.json";
const SCRIPT: &str = include_str!("../../../scripts/smsforge-build.sh");

fn resolve(root: &Path, relative: &Path) -> Result<PathBuf, String> {
    if relative.is_absolute()
        || !relative
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
    {
        return Err("O caminho deve estar contido no projeto.".into());
    }
    let file = root
        .join(relative)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if !file.starts_with(root) {
        return Err("O arquivo aponta para fora do projeto.".into());
    }
    Ok(file)
}

fn json(file: &Path) -> Result<Value, String> {
    if fs::metadata(file).map_err(|e| e.to_string())?.len() > 8 * 1024 * 1024 {
        return Err("Manifesto ou recibo excede 8 MiB.".into());
    }
    serde_json::from_slice(&fs::read(file).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}

fn home() -> Result<PathBuf, String> {
    std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or("Diretório pessoal indisponível.".into())
}

fn forge() -> Result<PathBuf, String> {
    let root = std::env::var_os("SMSFORGE_ROOT")
        .map(PathBuf::from)
        .unwrap_or(home()?.join("Projects/SMSForge"));
    if !root.join("tools/sms_wrapper/build_inner.py").is_file() {
        return Err("Configure SMSFORGE_ROOT com a instalação do SMSForge.".into());
    }
    root.canonicalize().map_err(|e| e.to_string())
}

fn sessions() -> Result<PathBuf, String> {
    let work = std::env::var_os("RDS_WORK_ROOT")
        .map(PathBuf::from)
        .unwrap_or(home()?.join("RetroDevStudio-work"));
    Ok(work.join("sessions/smsforge"))
}

#[derive(Serialize)]
pub struct Variant {
    path: String,
    label: String,
}
#[derive(Serialize)]
pub struct Project {
    directory: PathBuf,
    name: String,
    variants: Vec<Variant>,
    arena: Option<fighting::Positions>,
    round_profile: Option<fighting::RoundProfile>,
    art: Option<preview::Art>,
    palettes: Option<preview::Palettes>,
    round_source: Option<String>,
}

fn candidate_recipes(root: &Path, name: &str) -> BTreeMap<String, String> {
    let mut choices = BTreeMap::new();
    let Ok(dir) = resolve(root, Path::new("out/candidates")) else {
        return choices;
    };
    let Ok(entries) = fs::read_dir(dir) else {
        return choices;
    };
    let mut entries: Vec<_> = entries.flatten().map(|e| e.file_name()).collect();
    entries.sort();
    for folder in entries {
        let rel = Path::new("out/candidates")
            .join(&folder)
            .join("build_record.json");
        let Ok(record) = resolve(root, &rel).and_then(|p| json(&p)) else {
            continue;
        };
        if record["schema"] != "smsforge.candidate_build/v1" || record["project"] != name {
            continue;
        }
        if let Some(inputs) = record["input_sha256"].as_object() {
            for recipe in inputs
                .keys()
                .filter(|p| p.ends_with(".json") && p.as_str() != NOMINAL)
            {
                let Ok(data) = resolve(root, Path::new(recipe)).and_then(|p| json(&p)) else {
                    continue;
                };
                if data["name"] == name
                    && data["platform"] == "sega_master_system"
                    && data["toolchain"].is_object()
                {
                    choices.insert(recipe.clone(), folder.to_string_lossy().replace('_', " "));
                }
            }
        }
    }
    choices
}

pub(crate) fn project_name(root: &Path) -> Result<Option<String>, String> {
    if !root.join(NOMINAL).is_file() {
        return Ok(None);
    }
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let manifest = json(&resolve(&root, Path::new(NOMINAL))?)?;
    Ok((manifest["platform"] == "sega_master_system")
        .then(|| manifest["name"].as_str().unwrap_or("").to_owned()))
}

fn inspect(directory: &Path) -> Result<Project, String> {
    let directory = directory.canonicalize().map_err(|e| e.to_string())?;
    let manifest = json(&resolve(&directory, Path::new(NOMINAL))?)?;
    if manifest["platform"] != "sega_master_system" {
        return Err("Selecione uma pasta SMSForge para Sega Master System.".into());
    }
    let name = manifest["name"]
        .as_str()
        .ok_or("Nome ausente no manifesto SMSForge.")?
        .to_owned();
    if name.is_empty()
        || Path::new(&name).file_name().and_then(|v| v.to_str()) != Some(name.as_str())
    {
        return Err("Nome de cartucho inválido.".into());
    }
    let mut variants = vec![Variant {
        path: NOMINAL.into(),
        label: "Projeto padrão".into(),
    }];
    variants.extend(
        candidate_recipes(&directory, &name)
            .into_iter()
            .map(|(path, label)| Variant { path, label }),
    );
    let arena = fighting::positions(&manifest)?;
    let round_profile = fighting::round_profile(&directory, &manifest)?;
    let art = arena.map(|_| preview::load(&directory)).transpose()?;
    let palettes = arena.and_then(|_| preview::palettes(&directory).ok());
    let round_source = arena
        .and_then(|_| resolve(&directory, Path::new("src/duel_mirror_round.inc")).ok())
        .filter(|path| fs::metadata(path).is_ok_and(|m| m.len() <= 256 * 1024))
        .and_then(|path| fs::read_to_string(path).ok());
    Ok(Project {
        palettes,
        round_source,
        arena,
        round_profile,
        art,
        directory,
        name,
        variants,
    })
}

#[tauri::command]
pub async fn smsforge_open(directory: String) -> Result<Project, String> {
    tauri::async_runtime::spawn_blocking(move || inspect(Path::new(&directory)))
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Serialize, Deserialize)]
pub struct Cartridge {
    session: String,
    name: String,
    variant: String,
    rom: PathBuf,
    sha256: String,
    bytes: u64,
    log: PathBuf,
    #[serde(default)]
    log_excerpt: String,
    #[serde(default)]
    sms_header_verified: bool,
}

fn log_tail(file: &Path) -> String {
    let Ok(mut stream) = fs::File::open(file) else {
        return String::new();
    };
    let len = stream.metadata().map(|m| m.len()).unwrap_or(0);
    let mut bytes = Vec::new();
    if stream
        .seek(SeekFrom::Start(len.saturating_sub(4096)))
        .is_err()
        || stream.read_to_end(&mut bytes).is_err()
    {
        return String::new();
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn new_session(project: &Path) -> Result<(String, PathBuf), String> {
    let root = sessions()?;
    if root.starts_with(project) {
        return Err("RDS_WORK_ROOT deve ficar fora do projeto SMSForge.".into());
    }
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    if root.starts_with(project) {
        return Err("A pasta de trabalho aponta para o projeto original.".into());
    }
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let id = format!("rds-sms-{time}-{}", std::process::id());
    let path = root.join(&id);
    fs::create_dir(&path).map_err(|e| e.to_string())?;
    Ok((id, path))
}

fn has_sms_header(data: &[u8]) -> bool {
    [0x7ff0, 0x3ff0, 0x1ff0].into_iter().any(|offset| {
        data.get(offset..offset + 16).is_some_and(|header| {
            header.starts_with(b"TMR SEGA") && matches!(header[15] >> 4, 3 | 4)
        })
    })
}

fn build(directory: String, variant: String) -> Result<Cartridge, String> {
    let _guard = BUILD
        .try_lock()
        .map_err(|_| "Já existe uma compilação SMSForge em andamento.")?;
    if !cfg!(target_os = "linux") {
        return Err("O build SMSForge com isolamento de arquivos está disponível no Linux.".into());
    }
    let project = inspect(Path::new(&directory))?;
    let manifest = json(&resolve(&project.directory, Path::new(&variant))?)?;
    if manifest["name"] != project.name
        || manifest["platform"] != "sega_master_system"
        || !manifest["toolchain"].is_object()
    {
        return Err("A variante precisa ser um manifesto do mesmo jogo e console.".into());
    }
    let forge = forge()?;
    let (id, session) = new_session(&project.directory)?;
    fighting::stage_profile(&project.directory, &manifest, &session)?;
    let log = session.join("build.log");
    let output = fs::File::create(&log).map_err(|e| e.to_string())?;
    let status = Command::new("bash")
        .args(["-c", SCRIPT, "retrodev-smsforge"])
        .arg(forge)
        .arg(&project.directory)
        .arg(&variant)
        .arg(&session)
        .stdout(output.try_clone().map_err(|e| e.to_string())?)
        .stderr(output)
        .status()
        .map_err(|e| e.to_string())?;
    let artifact = Path::new("changes/out/candidates").join(&id);
    if !status.success() {
        let compiler_log = session.join(&artifact).join("logs_build.txt");
        return Err(format!(
            "{}\n{}\nLog: {}",
            log_tail(&log),
            log_tail(&compiler_log),
            log.display()
        ));
    }
    let record = json(&resolve(&session, &artifact.join("build_record.json"))?)?;
    let rom_rel = Path::new("rom").join(format!("{}.sms", project.name));
    let rom = resolve(&session, &artifact.join(&rom_rel))?;
    let data = fs::read(&rom).map_err(|e| e.to_string())?;
    let sha256 = sha256_hex(&data);
    let sms_header_verified = has_sms_header(&data);
    if project.arena.is_some() && !sms_header_verified {
        return Err(format!(
            "A ROM de luta não contém o cabeçalho de cartucho Sega Master System. Log: {}",
            log.display()
        ));
    }
    if data.is_empty()
        || record["schema"] != "smsforge.candidate_build/v1"
        || record["project"] != project.name
        || record["axes"]["build"] != true
        || record["axes"]["validation_report"] != true
        || record["rom_path"]
            != Path::new("out/candidates")
                .join(&id)
                .join(&rom_rel)
                .to_string_lossy()
                .as_ref()
        || record["rom_sha256"] != sha256
        || record["rom_bytes"].as_u64() != Some(data.len() as u64)
    {
        return Err(format!(
            "A ROM e o recibo da compilação divergem. Log: {}",
            log.display()
        ));
    }
    let result = Cartridge {
        sms_header_verified,
        session: id,
        name: project.name,
        variant,
        rom,
        sha256,
        bytes: data.len() as u64,
        log_excerpt: log_tail(&log),
        log,
    };
    fs::write(
        session.join("cartridge.json"),
        serde_json::to_vec_pretty(&result).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    Ok(result)
}

#[tauri::command]
pub async fn smsforge_build(directory: String, variant: String) -> Result<Cartridge, String> {
    tauri::async_runtime::spawn_blocking(move || build(directory, variant))
        .await
        .map_err(|e| e.to_string())?
}

fn resolve_cartridge(root: &Path, id: &str) -> Result<(PathBuf, PathBuf), String> {
    if !id
        .strip_prefix("rds-sms-")
        .and_then(|suffix| suffix.split_once('-'))
        .is_some_and(|(time, pid)| time.parse::<u128>().is_ok() && pid.parse::<u32>().is_ok())
    {
        return Err("Sessão de build inválida.".into());
    }
    let dir = resolve(root, Path::new(id))?;
    let result: Cartridge =
        serde_json::from_value(json(&resolve(&dir, Path::new("cartridge.json"))?)?)
            .map_err(|e| e.to_string())?;
    let rel = Path::new("changes/out/candidates")
        .join(id)
        .join("rom")
        .join(format!("{}.sms", result.name));
    let rom = resolve(&dir, &rel)?;
    if result.session != id
        || rom != result.rom
        || sha256_hex(&fs::read(&rom).map_err(|e| e.to_string())?) != result.sha256
    {
        return Err("A ROM mudou após o build. Compile novamente.".into());
    }
    Ok((dir, rom))
}

static ACTIVE_PLAY: Mutex<Option<(String, PathBuf)>> = Mutex::new(None);

#[tauri::command]
pub fn smsforge_sample(play: String) -> Result<Value, String> {
    let active = ACTIVE_PLAY.lock().map_err(|e| e.to_string())?;
    let (_, dir) = active
        .as_ref()
        .filter(|(key, _)| key == &play)
        .ok_or("Sessão do Emulicious encerrada ou substituída.")?;
    if let Ok(reason) = fs::read_to_string(dir.join("observer-unavailable")) {
        return Err(reason);
    }
    let file = dir.join("studio-sample.json");
    let age = fs::metadata(&file)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok());
    if age.is_none_or(|t| t.as_secs() >= 3) {
        return Err("Aguardando uma amostra atual da ROM nesta sessão.".into());
    }
    json(&file)
}

fn launch(id: String) -> Result<String, String> {
    let root = sessions()?.canonicalize().map_err(|e| e.to_string())?;
    let (dir, rom) = resolve_cartridge(&root, &id)?;
    let forge = forge()?;
    let epoch = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let emu = dir.join(format!("emulicious-{epoch}"));
    fs::create_dir(&emu).map_err(|e| e.to_string())?;
    let installed = forge.join("tools/emuladores/emulicious");
    let jar = emu.join("Emulicious.jar");
    fs::copy(installed.join("Emulicious.jar"), &jar)
        .map_err(|e| format!("Emulicious indisponível: {e}"))?;
    fs::copy(installed.join("License.txt"), emu.join("License.txt")).map_err(|e| e.to_string())?;
    let java = forge.join(".runtime/bin/java");
    fs::write(
        emu.join("SmsSessionObserver.java"),
        include_str!("../../../scripts/SmsSessionObserver.java"),
    )
    .map_err(|e| e.to_string())?;
    fs::write(
        emu.join("observe.sh"),
        include_str!("../../../scripts/smsforge-observe.sh"),
    )
    .map_err(|e| e.to_string())?;
    let deck = fs::read_to_string("/sys/class/dmi/id/product_name").unwrap_or_default();
    let mut command = Command::new("bash");
    command
        .args(["-c", SCRIPT, "retrodev-smsforge", "--play"])
        .arg(&emu);
    if deck.trim() == "Jupiter" && installed.join("emulicious-deck").is_file() {
        let launcher = emu.join("emulicious-deck");
        fs::copy(installed.join("emulicious-deck"), &launcher).map_err(|e| e.to_string())?;
        let mut paths = vec![forge.join(".runtime/bin")];
        paths.extend(std::env::split_paths(
            &std::env::var_os("PATH").unwrap_or_default(),
        ));
        command
            .env(
                "PATH",
                std::env::join_paths(paths).map_err(|e| e.to_string())?,
            )
            .env("JDK_JAVA_OPTIONS", "-Xmx256m -XX:ActiveProcessorCount=1")
            .arg(launcher);
    } else {
        command
            .arg(if java.is_file() {
                java
            } else {
                PathBuf::from("java")
            })
            .args(["-Xmx256m", "-XX:ActiveProcessorCount=1", "-jar"])
            .arg(&jar)
            .args(["-set", "Update=0"]);
    }
    let log = fs::File::create(emu.join("emulicious.log")).map_err(|e| e.to_string())?;
    let mut child = command
        .env("RDS_SMS_CARTRIDGE", &rom)
        .env("RDS_SMS_FORGE", &forge)
        .current_dir(&emu)
        .arg(rom)
        .stdin(Stdio::null())
        .stdout(log.try_clone().map_err(|e| e.to_string())?)
        .stderr(log)
        .spawn()
        .map_err(|e| format!("Falha ao iniciar o Emulicious: {e}"))?;
    loop {
        if let Some(exit) = child.try_wait().map_err(|e| e.to_string())? {
            return Err(format!(
                "Emulicious encerrou ({exit}).\n{}",
                log_tail(&emu.join("emulicious.log"))
            ));
        }
        if emu.join("admitido").is_file() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(150));
    }
    std::thread::sleep(std::time::Duration::from_millis(900));
    if let Some(exit) = child.try_wait().map_err(|e| e.to_string())? {
        return Err(format!(
            "Emulicious encerrou ({exit}).\n{}",
            log_tail(&emu.join("emulicious.log"))
        ));
    }
    let key = format!("{id}/{epoch}");
    *ACTIVE_PLAY.lock().map_err(|e| e.to_string())? = Some((key.clone(), emu));
    let launched = key.clone();
    std::thread::spawn(move || {
        let _ = child.wait();
        if let Ok(mut active) = ACTIVE_PLAY.lock() {
            if active.as_ref().is_some_and(|(k, _)| k == &launched) {
                *active = None;
            }
        }
    });
    Ok(key)
}

#[tauri::command]
pub async fn smsforge_play(session: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || launch(session))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cartridge_header_distinguishes_sms_and_game_gear() {
        let mut rom = vec![0; 0x8000];
        rom[0x7ff0..0x7ff8].copy_from_slice(b"TMR SEGA");
        rom[0x7fff] = 0x4c;
        assert!(has_sms_header(&rom));
        rom[0x7fff] = 0x7c;
        assert!(!has_sms_header(&rom));
        assert!(!has_sms_header(&rom[..0x2000]));
    }

    #[test]
    fn indexed_fighting_recipe_belongs_to_selected_game() {
        let root = std::env::temp_dir().join(format!(
            "rds-sms-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        for d in [".mddev", "recipes", "out/candidates/duelo"] {
            fs::create_dir_all(root.join(d)).unwrap();
        }
        let manifest =
            serde_json::json!({"name":"demo","platform":"sega_master_system","toolchain":{}});
        for f in [NOMINAL, "recipes/fight.json"] {
            fs::write(root.join(f), manifest.to_string()).unwrap();
        }
        fs::write(
            root.join("recipes/other.json"),
            serde_json::json!({"name":"outro","platform":"sega_master_system","toolchain":{}})
                .to_string(),
        )
        .unwrap();
        let record = serde_json::json!({"schema":"smsforge.candidate_build/v1","project":"demo","input_sha256":{"recipes/fight.json":"a","recipes/other.json":"b","../wrong.json":"c"}});
        fs::write(
            root.join("out/candidates/duelo/build_record.json"),
            record.to_string(),
        )
        .unwrap();
        let p = inspect(&root).unwrap();
        assert_eq!(p.variants.len(), 2);
        assert_eq!(p.variants[1].path, "recipes/fight.json");
        assert!(resolve(&root, Path::new("../wrong.json")).is_err());
        let id = "rds-sms-123-4";
        let session = root.join(id);
        let rom_dir = session.join("changes/out/candidates").join(id).join("rom");
        fs::create_dir_all(&rom_dir).unwrap();
        let rom = rom_dir.join("demo.sms");
        fs::write(&rom, b"original").unwrap();
        let receipt = Cartridge {
            sms_header_verified: false,
            session: id.into(),
            name: "demo".into(),
            variant: NOMINAL.into(),
            rom: rom.clone(),
            sha256: sha256_hex(b"original"),
            bytes: 8,
            log: session.join("build.log"),
            log_excerpt: String::new(),
        };
        fs::write(
            session.join("cartridge.json"),
            serde_json::to_vec(&receipt).unwrap(),
        )
        .unwrap();
        assert_eq!(resolve_cartridge(&root, id).unwrap().1, rom);
        fs::write(&rom, b"changed").unwrap();
        assert!(resolve_cartridge(&root, id).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
