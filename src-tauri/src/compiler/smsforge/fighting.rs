//! Create independent authored projects from a locally installed fighting recipe.
use super::{forge, home, inspect, json, resolve, Project, BUILD, NOMINAL};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::BTreeSet, fs, io::Write, path::Path};

const DONOR: &str = "SMS_projects/master_of_fighters";
const RECIPE: &str = "out/diagnostics/alis_guardioes_g6/chapter.json";
const RECORD: &str = "out/candidates/alis_guardioes_g6e/build_record.json";
const ROUND: &str = "src/duel_mirror_round.inc";
const ROUND_INIT: &str = "mof_duel_init_pair(&mirror_initial_duel, scene_geometry, MOF_DUEL_HOLD,";
const TAG: &str = "smsforge.fighting.g6e/v1";
const P1: &str = "RDS_P1_START_X";
const P2: &str = "RDS_P2_START_X";
const PROFILE_INPUTS: [(&str, &str, &str, &str, &str); 4] = [
    (
        "inc/duel_rules.h",
        "#define MOF_DUEL_HEAVY_HITSTOP 11u",
        "#define MOF_DUEL_HEAVY_HITSTOP RDS_SMS_IMPACT_TICKS",
        "pausa de impacto",
        "RDS_SMS_IMPACT_TICKS",
    ),
    (
        "src/duel_mirror_port.inc",
        "view->x += duel.hitstop & 1u ? 1u : (uint8_t)-1;",
        "view->x += duel.hitstop & 1u ? RDS_SMS_SHAKE_PIXELS : (uint8_t)-RDS_SMS_SHAKE_PIXELS;",
        "tremor de impacto",
        "RDS_SMS_SHAKE_PIXELS",
    ),
    (
        "src/alis_chapter.c",
        "port_apron_scroll=16u-(center>>3);",
        "port_apron_scroll=RDS_SMS_APRON_OFFSET-(center>>RDS_SMS_APRON_SHIFT);",
        "rolagem do plano distante",
        "RDS_SMS_APRON_OFFSET",
    ),
    (
        ROUND,
        "mof_magic_plan(&duel,16u-((duel.fighters[0].x+duel.fighters[1].x)>>4));",
        "mof_magic_plan(&duel,RDS_SMS_APRON_OFFSET-((duel.fighters[0].x+duel.fighters[1].x)>>(1+RDS_SMS_APRON_SHIFT)));",
        "alinhamento dos efeitos com o plano distante",
        "RDS_SMS_APRON_OFFSET",
    ),
];
const PROFILE_KEYS: [&str; 4] = [
    "RDS_SMS_IMPACT_TICKS",
    "RDS_SMS_SHAKE_PIXELS",
    "RDS_SMS_APRON_OFFSET",
    "RDS_SMS_APRON_SHIFT",
];

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct RoundProfile {
    impact_ticks: u8,
    shake_pixels: u8,
    apron_offset: u8,
    apron_shift: u8,
}

impl RoundProfile {
    fn validate(self) -> Result<Self, String> {
        if !(4..=15).contains(&self.impact_ticks)
            || self.shake_pixels > 3
            || self.apron_offset > 31
            || !(1..=4).contains(&self.apron_shift)
        {
            return Err("Use pausa de 4 a 15 quadros, tremor de 0 a 3 px, margem de 0 a 31 px e divisor 2, 4, 8 ou 16.".into());
        }
        Ok(self)
    }

    fn read(manifest: &Value) -> Result<Self, String> {
        let defs = &manifest["toolchain"]["defines"];
        if profile_requested(manifest) && PROFILE_KEYS.iter().any(|key| defs.get(*key).is_none()) {
            return Err("O perfil da receita precisa das quatro definições de autoria.".into());
        }
        let read = |key: &str, default: u8| match defs.get(key) {
            None => Ok(default),
            Some(value) => value
                .as_u64()
                .and_then(|number| u8::try_from(number).ok())
                .ok_or_else(|| format!("Definição inválida: {key}.")),
        };
        Self {
            impact_ticks: read(PROFILE_KEYS[0], 11)?,
            shake_pixels: read(PROFILE_KEYS[1], 1)?,
            apron_offset: read(PROFILE_KEYS[2], 16)?,
            apron_shift: read(PROFILE_KEYS[3], 3)?,
        }
        .validate()
    }

    fn write(self, manifest: &mut Value) {
        let values = [
            self.impact_ticks,
            self.shake_pixels,
            self.apron_offset,
            self.apron_shift,
        ];
        for (key, value) in PROFILE_KEYS.into_iter().zip(values) {
            manifest["toolchain"]["defines"][key] = json!(value);
        }
    }
}

fn profile_requested(manifest: &Value) -> bool {
    PROFILE_KEYS
        .iter()
        .any(|key| manifest["toolchain"]["defines"].get(*key).is_some())
}

fn profile_sources(root: &Path) -> Result<Vec<(&'static str, String)>, String> {
    let stage_header = resolve(
        root,
        Path::new("out/diagnostics/alis_espacoporto_e2/panels/alis_pages.h"),
    )?;
    if fs::metadata(&stage_header)
        .map_err(|error| error.to_string())?
        .len()
        > 128 * 1024
    {
        return Err("Catálogo de planos fora do limite.".into());
    }
    let stage_header = fs::read_to_string(stage_header).map_err(|error| error.to_string())?;
    if !stage_header
        .lines()
        .any(|line| line.starts_with("#define MOF_PORT_SKY "))
    {
        return Err("O atlas não fornece a faixa de rolagem distante do porto.".into());
    }
    PROFILE_INPUTS
        .into_iter()
        .map(|(relative, anchor, replacement, label, key)| {
            let path = resolve(root, Path::new(relative))?;
            if fs::metadata(&path)
                .map_err(|error| error.to_string())?
                .len()
                > 256 * 1024
            {
                return Err(format!("Fonte do round excede o limite: {relative}."));
            }
            let source = fs::read_to_string(path).map_err(|error| error.to_string())?;
            if source.matches(anchor).count() != 1 || source.contains(key) {
                return Err(format!(
                    "A versão da receita mudou a rotina de {label} ({relative})."
                ));
            }
            Ok((relative, source.replacen(anchor, replacement, 1)))
        })
        .collect()
}

pub(super) fn round_profile(root: &Path, manifest: &Value) -> Result<Option<RoundProfile>, String> {
    if manifest["retrodev"]["template"] != TAG {
        return Ok(None);
    }
    let profile = RoundProfile::read(manifest)?;
    match profile_sources(root) {
        Ok(_) => Ok(Some(profile)),
        Err(error) if profile_requested(manifest) => Err(error),
        Err(_) => Ok(None),
    }
}

// Publish the actual compiler inputs in the private overlay. Old manifests
// (and other SMSForge variants) retain the original C and binary defaults.
pub(super) fn stage_profile(root: &Path, manifest: &Value, session: &Path) -> Result<(), String> {
    if manifest["retrodev"]["template"] != TAG || !profile_requested(manifest) {
        return Ok(());
    }
    let profile = RoundProfile::read(manifest)?;
    let sources = profile_sources(root)?;
    #[cfg(unix)]
    let overlay = {
        use std::os::unix::fs::DirBuilderExt;
        let mut builder = fs::DirBuilder::new();
        builder.mode(0o700);
        builder
    };
    #[cfg(not(unix))]
    let overlay = fs::DirBuilder::new();
    overlay
        .create(session.join("changes"))
        .map_err(|error| error.to_string())?;
    for (relative, source) in sources {
        let target = session.join("changes").join(relative);
        fs::create_dir_all(target.parent().ok_or("Pasta de fontes ausente.")?)
            .map_err(|error| error.to_string())?;
        fs::write(target, source).map_err(|error| error.to_string())?;
    }
    let record = serde_json::to_vec_pretty(&profile).map_err(|error| error.to_string())?;
    fs::write(session.join("round-profile.json"), record).map_err(|error| error.to_string())
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
pub struct Positions {
    p1: u8,
    p2: u8,
}

impl Positions {
    const TEMPLATE_DEFAULT: Self = Self { p1: 111, p2: 144 };

    fn validate(self) -> Result<Self, String> {
        if self.p1 < 43 || self.p2 > 212 || self.p2.saturating_sub(self.p1) < 24 {
            return Err("Use X entre 43 e 212 e deixe 24 pixels entre os lutadores.".into());
        }
        Ok(self)
    }
}

fn bind_round_positions(source: &str) -> Result<String, String> {
    let incompatible =
        || format!("Não foi possível ligar as posições iniciais da receita G6e em {ROUND}.");
    let (prefix, call) = source.split_once(ROUND_INIT).ok_or_else(incompatible)?;
    let end = call
        .split_inclusive('\n')
        .scan(0, |offset, line| {
            let start = *offset;
            *offset += line.len();
            Some((start, line))
        })
        .filter(|(_, line)| !line.trim_start().starts_with('#'))
        .find_map(|(start, line)| line.find(')').map(|index| start + index))
        .ok_or_else(incompatible)?;
    let arguments = &call[..end];
    let fields: Vec<_> = arguments.rsplitn(6, ',').collect();
    let [gap, right, left, p2, p1, fighters] = fields.as_slice() else {
        return Err(incompatible());
    };
    let defaults = Positions::TEMPLATE_DEFAULT;
    if call.contains(ROUND_INIT)
        || fighters
            .trim_end()
            .rsplit(|character: char| character == ',' || character.is_whitespace())
            .next()
            != Some("MOF_DUEL_ALIS")
        || p1.trim() != defaults.p1.to_string()
        || p2.trim() != defaults.p2.to_string()
        || left.trim() != "MOF_DUEL_ARENA_MARGIN"
        || right.trim() != "255 - MOF_DUEL_ARENA_MARGIN"
        || gap.trim() != "24"
    {
        return Err(incompatible());
    }

    // Bind only the two coordinate arguments. The first fighter can be a
    // different expression in each preprocessor branch of the same call.
    let start = prefix.len() + ROUND_INIT.len() + fighters.len() + 1;
    let end = start + p1.len() + 1 + p2.len();
    let mut wired = source.to_owned();
    wired.replace_range(start..end, &format!(" {P1}, {P2}"));
    Ok(wired)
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
    fs::write(file, bind_round_positions(&code)?).map_err(|e| e.to_string())?;
    let meta = root.join(".mddev");
    fs::create_dir(&meta).map_err(|e| e.to_string())?;
    super::preview::generate(source, &meta)?;
    manifest["name"] = json!(name);
    manifest["retrodev"] = json!({"template":TAG,"source_recipe":RECIPE});
    manifest["toolchain"]["defines"][P1] = json!(Positions::TEMPLATE_DEFAULT.p1);
    manifest["toolchain"]["defines"][P2] = json!(Positions::TEMPLATE_DEFAULT.p2);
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
    let result = materialize(&source, &root, name).and_then(|()| inspect(&root));
    if result.is_err() {
        let _ = fs::remove_dir_all(&root);
    }
    result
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
    previous_profile: Option<RoundProfile>,
    next_profile: Option<RoundProfile>,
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
    match (previous_profile, next_profile) {
        (Some(previous), Some(next)) => {
            if round_profile(&root, &manifest)? != Some(previous) {
                return Err(
                    "O perfil do round mudou no disco. Reabra o projeto antes de editar.".into(),
                );
            }
            next.validate()?.write(&mut manifest);
        }
        (None, None) => {}
        _ => return Err("O salvamento precisa dos dois estados do perfil.".into()),
    }
    manifest["toolchain"]["defines"][P1] = json!(next.p1);
    manifest["toolchain"]["defines"][P2] = json!(next.p2);
    write_manifest(&file, &manifest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn template_binds_only_the_round_positions_in_both_donor_layouts() {
        let fighters = [
            "MOF_DUEL_ALIS, MOF_DUEL_ALIS",
            "#ifdef MOF_ALIS_PROLOGUE\n chapter.fighter,\n#elif defined(MOF_HAYATO_VERSUS_PILOT)\n chapter.story ? MOF_DUEL_ALIS : MOF_DUEL_HAYATO,\n#else\n MOF_DUEL_ALIS,\n#endif\n MOF_DUEL_ALIS",
        ];
        for selection in fighters {
            let before = format!(
                "other_call(MOF_DUEL_ALIS, MOF_DUEL_ALIS, 111, 144);\nif (!{ROUND_INIT}\n{selection},"
            );
            let after = ",\n MOF_DUEL_ARENA_MARGIN, 255 - MOF_DUEL_ARENA_MARGIN, 24)) halt();";
            let source = format!("{before} 111,\n 144{after}");
            assert_eq!(
                bind_round_positions(&source).unwrap(),
                format!("{before} {P1}, {P2}{after}"),
            );
            assert!(bind_round_positions(&source.repeat(2)).is_err());
            assert!(bind_round_positions(&source.replace("111,\n 144", "115, 144")).is_err());
        }
    }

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

    #[test]
    fn round_profile_uses_native_defaults_and_requires_a_complete_valid_edit() {
        let mut manifest = json!({"retrodev": {"template": TAG}, "toolchain": {"defines": {}}});
        let base = RoundProfile::read(&manifest).unwrap();
        assert_eq!(base.impact_ticks, 11);
        assert!(!profile_requested(&manifest));
        let edit = RoundProfile {
            impact_ticks: 8,
            shake_pixels: 2,
            apron_offset: 23,
            apron_shift: 2,
        };
        edit.validate().unwrap().write(&mut manifest);
        assert_eq!(RoundProfile::read(&manifest).unwrap(), edit);
        manifest["toolchain"]["defines"][PROFILE_KEYS[1]] = json!(4);
        assert!(RoundProfile::read(&manifest).is_err());
        manifest["toolchain"]["defines"]
            .as_object_mut()
            .unwrap()
            .remove(PROFILE_KEYS[2]);
        assert!(RoundProfile::read(&manifest).is_err());
    }
}
