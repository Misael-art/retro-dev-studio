//! Build de cartuchos Master System pela toolchain do Studio (Experimental).
//!
//! SDCC e devkitSMS vêm do `toolchains/host-requirements.lock.json`, instalados pelo
//! host-manager (`toolchains/sdcc`, `toolchains/devkitsms`). O plano reproduz a sequência
//! de um projeto devkitSMS: cada `src/*.c` com `sdcc -c -mz80`, link com `crt0_sms.rel`
//! primeiro, `--data-loc 0xC000` e SMSlib/PSGlib, e empacotamento com `makesms`. As opções
//! vêm do manifesto `.mddev/project.json` (`toolchain.defines`, `include_dirs`,
//! `code_size_sources`/`optimization`, `link_extra`, `mapper_code_banks`, `makesms_extra`)
//! e são validadas antes de qualquer processo. Nenhum shell interpreta argumentos.

use serde::Serialize;
use serde_json::Value;
use std::ffi::OsString;
use std::fs;
use std::path::{Component, Path, PathBuf};

const MAX_DEFINES: usize = 32;

/// Toolchain localizada: SDCC e a árvore devkitSMS compilada com ele.
#[derive(Debug, Clone)]
pub struct SmsToolchain {
    pub sdcc_home: PathBuf,
    pub devkitsms: PathBuf,
}

fn exe(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

impl SmsToolchain {
    /// `RDS_SDCC_HOME`/`RDS_DEVKITSMS_HOME` ou o cache nativo ativo do host-manager.
    pub fn locate() -> Result<Self, String> {
        let cache = crate::emulator::libretro_ffi::active_host_cache_root();
        let pick = |env: &str, folder: &str| {
            std::env::var_os(env).map(PathBuf::from).or_else(|| {
                cache
                    .as_ref()
                    .map(|root| root.join("toolchains").join(folder))
            })
        };
        let toolchain = Self {
            sdcc_home: pick("RDS_SDCC_HOME", "sdcc").ok_or(
                "SDCC não encontrado. Instale a toolchain do Studio (npm run host:ensure) ou defina RDS_SDCC_HOME.",
            )?,
            devkitsms: pick("RDS_DEVKITSMS_HOME", "devkitsms").ok_or(
                "devkitSMS não encontrado. Instale a toolchain do Studio (npm run host:ensure) ou defina RDS_DEVKITSMS_HOME.",
            )?,
        };
        for required in toolchain.required_files() {
            if !required.is_file() {
                return Err(format!(
                    "Toolchain Master System incompleta: {} ausente. Rode npm run host:ensure.",
                    required.display()
                ));
            }
        }
        Ok(toolchain)
    }

    pub fn sdcc(&self) -> PathBuf {
        self.sdcc_home.join("bin").join(exe("sdcc"))
    }
    pub fn makesms(&self) -> PathBuf {
        if cfg!(windows) {
            self.devkitsms.join("makesms/Windows/makesms.exe")
        } else {
            self.devkitsms.join("makesms/makesms")
        }
    }
    pub fn crt0(&self) -> PathBuf {
        self.devkitsms.join("crt0/crt0_sms.rel")
    }
    pub fn smslib(&self) -> PathBuf {
        self.devkitsms.join("SMSlib/SMSlib.lib")
    }
    pub fn psglib(&self) -> PathBuf {
        self.devkitsms.join("PSGlib/PSGlib.lib")
    }
    pub fn include_dirs(&self) -> [PathBuf; 2] {
        [
            self.devkitsms.join("SMSlib/src"),
            self.devkitsms.join("PSGlib/src"),
        ]
    }
    pub fn required_files(&self) -> Vec<PathBuf> {
        vec![
            self.sdcc(),
            self.makesms(),
            self.crt0(),
            self.smslib(),
            self.psglib(),
            self.devkitsms.join("SMSlib/src/SMSlib.h"),
            self.devkitsms.join("PSGlib/src/PSGlib.h"),
        ]
    }
}

/// Sequência de processos de um build; cada comando é argv puro.
#[derive(Debug, Clone)]
pub struct SmsBuildPlan {
    pub workdir: PathBuf,
    pub commands: Vec<Vec<OsString>>,
    pub map: PathBuf,
    pub rom: PathBuf,
    pub code_banks: Vec<(String, u8)>,
    pub padding: Option<String>,
}

fn toolchain_section(manifest: &Value) -> Result<&serde_json::Map<String, Value>, String> {
    match &manifest["toolchain"] {
        Value::Object(section) => Ok(section),
        Value::Null => Err("O manifesto não declara a seção toolchain.".into()),
        _ => Err("toolchain do manifesto deve ser um objeto.".into()),
    }
}

fn strings(value: Option<&Value>, label: &str) -> Result<Vec<String>, String> {
    match value {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| {
                item.as_str()
                    .filter(|text| !text.is_empty())
                    .map(str::to_owned)
                    .ok_or_else(|| format!("{label} deve conter apenas textos não vazios."))
            })
            .collect(),
        Some(_) => Err(format!("{label} deve ser uma lista.")),
    }
}

fn is_c_identifier(name: &str, prefix: &str) -> bool {
    name.starts_with(prefix)
        && name.chars().enumerate().all(|(index, c)| {
            c == '_' || c.is_ascii_uppercase() || (index > 0 && c.is_ascii_digit())
        })
}

/// `-DNOME=valor` em ordem alfabética; nomes C maiúsculos e inteiros 0..65535.
pub fn compiler_defines(manifest: &Value) -> Result<Vec<String>, String> {
    let section = toolchain_section(manifest)?;
    let Some(values) = section.get("defines") else {
        return Ok(Vec::new());
    };
    let values = values
        .as_object()
        .ok_or("toolchain.defines deve ser um objeto.")?;
    if values.len() > MAX_DEFINES {
        return Err(format!(
            "toolchain.defines aceita até {MAX_DEFINES} entradas."
        ));
    }
    let mut names: Vec<_> = values.keys().collect();
    names.sort();
    names
        .into_iter()
        .map(|name| {
            let value = values[name].as_u64().filter(|value| *value <= 65_535);
            match value {
                Some(value) if is_c_identifier(name, "") => Ok(format!("-D{name}={value}")),
                _ => Err(format!(
                    "Define {name} exige nome C maiúsculo e inteiro de 0 a 65535."
                )),
            }
        })
        .collect()
}

fn inside(root: &Path, relative: &str, label: &str) -> Result<PathBuf, String> {
    let path = Path::new(relative);
    if path.is_absolute()
        || !path
            .components()
            .all(|component| matches!(component, Component::Normal(_) | Component::CurDir))
    {
        return Err(format!("{label} deve ficar dentro do projeto: {relative}"));
    }
    Ok(root.join(path))
}

/// `inc/` do projeto e `toolchain.include_dirs`, sempre contidos no projeto.
pub fn project_include_dirs(root: &Path, manifest: &Value) -> Result<Vec<PathBuf>, String> {
    let section = toolchain_section(manifest)?;
    let mut dirs = Vec::new();
    if root.join("inc").is_dir() {
        dirs.push(root.join("inc"));
    }
    for value in strings(section.get("include_dirs"), "toolchain.include_dirs")? {
        let dir = inside(root, &value, "include_dir")?;
        if !dir.is_dir() {
            return Err(format!("include_dir ausente: {value}"));
        }
        dirs.push(dir);
    }
    Ok(dirs)
}

fn uses_code_size(section: &serde_json::Map<String, Value>, source: &str) -> Result<bool, String> {
    if section.get("optimization").and_then(Value::as_str) == Some("code_size") {
        return Ok(true);
    }
    Ok(strings(
        section.get("code_size_sources"),
        "toolchain.code_size_sources",
    )?
    .iter()
    .any(|wanted| wanted.replace('\\', "/") == source))
}

fn makesms_padding(extra: &[String]) -> Result<Option<String>, String> {
    let policies: Vec<_> = extra
        .iter()
        .filter(|option| matches!(option.as_str(), "-pp" | "-pm"))
        .collect();
    match policies.as_slice() {
        [] => Ok(None),
        [one] => Ok(Some((*one).clone())),
        _ => Err("Declare apenas uma política de preenchimento do makesms.".into()),
    }
}

/// Bancos de código nomeados (`SMSBANK_*`, 2..63), sem disputar bancos de `-mbank`.
pub fn mapper_code_banks(manifest: &Value) -> Result<Vec<(String, u8)>, String> {
    let section = toolchain_section(manifest)?;
    let Some(banks) = section.get("mapper_code_banks") else {
        return Ok(Vec::new());
    };
    let banks = banks
        .as_object()
        .ok_or("mapper_code_banks deve ser um objeto.")?;
    let extra = strings(section.get("makesms_extra"), "toolchain.makesms_extra")?;
    let mut reserved = std::collections::BTreeSet::new();
    if !banks.is_empty() {
        for (index, option) in extra.iter().enumerate() {
            if option != "-mbank" {
                continue;
            }
            let spec = extra
                .get(index + 1)
                .ok_or("-mbank sem arquivo de entrada.")?;
            let fields: Vec<_> = spec.rsplitn(4, ':').collect();
            if fields.len() != 4 {
                return Err("-mbank deve identificar arquivo e três campos.".into());
            }
            let count: u32 = fields[1]
                .parse()
                .map_err(|_| "-mbank com contagem inválida.")?;
            let first: u32 = fields[0]
                .parse()
                .map_err(|_| "-mbank com banco inicial inválido.")?;
            reserved.extend(first..first + count);
        }
    }
    let mut result = Vec::new();
    for (name, bank) in banks {
        let bank = bank
            .as_u64()
            .filter(|bank| (2..=63).contains(bank))
            .filter(|_| is_c_identifier(name, "SMSBANK_"))
            .ok_or_else(|| format!("Área ou banco de código inválido: {name}."))?;
        if !reserved.insert(bank as u32) {
            return Err(format!("O banco {bank} tem dois donos."));
        }
        result.push((name.clone(), bank as u8));
    }
    Ok(result)
}

/// Plano completo dentro de `workdir` (cópia de trabalho do projeto). Saídas em `out_rel`.
pub fn plan(
    toolchain: &SmsToolchain,
    workdir: &Path,
    manifest: &Value,
    name: &str,
    out_rel: &Path,
) -> Result<SmsBuildPlan, String> {
    if name.is_empty() || name.contains(['/', '\\']) || name == "." || name == ".." {
        return Err("Nome de projeto inválido para o cartucho.".into());
    }
    let section = toolchain_section(manifest)?;
    let defines = compiler_defines(manifest)?;
    let includes = project_include_dirs(workdir, manifest)?;
    let link_extra = strings(section.get("link_extra"), "toolchain.link_extra")?;
    let makesms_extra = strings(section.get("makesms_extra"), "toolchain.makesms_extra")?;
    let padding = makesms_padding(&makesms_extra)?;
    let code_banks = mapper_code_banks(manifest)?;
    let mut options = makesms_extra.iter();
    while let Some(option) = options.next() {
        match option.as_str() {
            "-pp" | "-pm" => {}
            "-mbank" => {
                let spec = options.next().ok_or("-mbank sem arquivo de entrada.")?;
                let file = spec.rsplitn(4, ':').last().unwrap_or_default();
                if !inside(workdir, file, "-mbank")?.is_file() {
                    return Err(format!("Arquivo de banco ausente: {file}"));
                }
            }
            other => {
                return Err(format!(
                    "Opção do makesms sem custódia de entradas: {other}"
                ))
            }
        }
    }

    let mut sources: Vec<String> = fs::read_dir(workdir.join("src"))
        .map_err(|_| "O projeto não tem a pasta src/.".to_string())?
        .flatten()
        .filter_map(|entry| {
            let file = entry.file_name().to_string_lossy().into_owned();
            (file.ends_with(".c") && entry.path().is_file()).then_some(file)
        })
        .collect();
    sources.sort();
    if sources.is_empty() {
        return Err("Nenhum .c em src/.".into());
    }

    let obj = out_rel.join("obj");
    let os = |value: &Path| value.as_os_str().to_owned();
    let mut commands = Vec::new();
    let mut objects = Vec::new();
    for file in &sources {
        let stem = file.trim_end_matches(".c");
        let object = obj.join(format!("{stem}.rel"));
        let mut command: Vec<OsString> = vec![
            os(&toolchain.sdcc()),
            "-c".into(),
            "-mz80".into(),
            "-o".into(),
            os(&object),
        ];
        command.extend(defines.iter().map(OsString::from));
        if uses_code_size(section, &format!("src/{file}"))? {
            command.push("--opt-code-size".into());
        }
        for dir in toolchain.include_dirs().iter().chain(includes.iter()) {
            let mut flag = OsString::from("-I");
            flag.push(dir);
            command.push(flag);
        }
        command.push(os(&Path::new("src").join(file)));
        commands.push(command);
        objects.push(object);
    }

    let ihx = obj.join(format!("{name}.ihx"));
    let mut link: Vec<OsString> = vec![
        os(&toolchain.sdcc()),
        "-o".into(),
        os(&ihx),
        "-mz80".into(),
        "--no-std-crt0".into(),
        "--data-loc".into(),
        "0xC000".into(),
    ];
    link.extend(link_extra.iter().map(OsString::from));
    link.extend(
        code_banks
            .iter()
            .map(|(area, bank)| OsString::from(format!("-Wl-b_{area}=0x{bank:02x}8000"))),
    );
    link.push(os(&toolchain.crt0()));
    link.extend(objects.iter().map(|object| os(object)));
    link.push(os(&toolchain.smslib()));
    link.push(os(&toolchain.psglib()));
    commands.push(link);

    let rom = out_rel.join("rom").join(format!("{name}.sms"));
    let mut pack: Vec<OsString> = vec![os(&toolchain.makesms())];
    pack.extend(makesms_extra.iter().map(OsString::from));
    pack.push(os(&ihx));
    pack.push(os(&rom));
    commands.push(pack);

    Ok(SmsBuildPlan {
        workdir: workdir.to_path_buf(),
        commands,
        map: workdir.join(obj.join(format!("{name}.map"))),
        rom: workdir.join(rom),
        code_banks,
        padding,
    })
}

// O instalador Windows 4.6.0 extraído pelo host-manager guarda cc1 sem
// extensão ao lado de sdcpp.exe. Um cc1 de outro GCC rejeita --obj-ext=.rel.
// Limitar a busca ao filho evita contaminar os builds SGDK e PVSnesLib.
fn windows_sdcc_environment(command: &mut std::process::Command, bin: &Path) -> Result<(), String> {
    if !bin.is_absolute() || !bin.join("cc1").is_file() {
        return Err(format!(
            "Pré-processador do SDCC ausente em {}. Rode npm run host:ensure.",
            bin.join("cc1").display()
        ));
    }
    command
        .env("GCC_EXEC_PREFIX", bin.join(""))
        .env("COMPILER_PATH", bin)
        .env("PATH", bin);
    Ok(())
}

pub(super) fn build_command(program: &std::ffi::OsStr) -> Result<std::process::Command, String> {
    let mut command = std::process::Command::new(program);
    let path = Path::new(program);
    if cfg!(windows) && path.file_name() == Some(std::ffi::OsStr::new("sdcc.exe")) {
        let bin = path.parent().ok_or("SDCC sem diretório.")?;
        windows_sdcc_environment(&mut command, bin)?;
    }
    Ok(command)
}

/// Roda o plano com argv puro, sem shell. O chamador cria `obj/` e `rom/`.
pub fn execute(plan: &SmsBuildPlan) -> Result<(), String> {
    for command in &plan.commands {
        let (program, args) = command
            .split_first()
            .ok_or_else(|| "Comando vazio.".to_string())?;
        let output = build_command(program)?
            .args(args)
            .current_dir(&plan.workdir)
            .output()
            .map_err(|error| format!("{}: {error}", program.to_string_lossy()))?;
        if !output.status.success() {
            return Err(format!(
                "Falha em {}.\n{}\n{}",
                program.to_string_lossy(),
                command_tail(&output.stdout),
                command_tail(&output.stderr)
            ));
        }
    }
    Ok(())
}

fn command_tail(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let text = text.trim();
    let count = text.chars().count();
    if count > 1800 {
        text.chars().skip(count - 1800).collect()
    } else {
        text.to_string()
    }
}

/// Confere no `.map` do linker que cada área nomeada começa no banco declarado e cabe em 16 KiB.
pub fn verify_code_bank_map(map: &str, banks: &[(String, u8)]) -> Result<(), String> {
    for (name, bank) in banks {
        let expected = ((*bank as u32) << 16) | 0x8000;
        let area = map.lines().find_map(|line| {
            let mut fields = line.split_whitespace();
            (fields.next() == Some(&format!("_{name}"))).then(|| {
                let start = fields.next().and_then(|v| u32::from_str_radix(v, 16).ok());
                let size = fields.next().and_then(|v| u32::from_str_radix(v, 16).ok());
                (start, size, fields.next() == Some("="))
            })
        });
        match area {
            Some((Some(start), Some(size), true))
                if start == expected && size > 0 && size <= 16_384 => {}
            _ => return Err(format!("A área {name} não cabe no banco {bank}.")),
        }
    }
    Ok(())
}

/// `-pp` exige ROM com tamanho potência de dois.
pub fn verify_padding(size: u64, padding: Option<&str>) -> Result<(), String> {
    if padding == Some("-pp") && !size.is_power_of_two() {
        return Err("makesms -pp produziu ROM sem tamanho potência de dois.".into());
    }
    if size == 0 || !size.is_multiple_of(16_384) {
        return Err(format!("Tamanho de ROM inválido: {size} bytes."));
    }
    Ok(())
}

/// Identidade da toolchain usada, gravada no recibo do cartucho.
#[derive(Debug, Clone, Serialize)]
pub struct ToolchainIdentity {
    pub sdcc_version: String,
    pub sdcc_sha256: String,
    pub makesms_sha256: String,
    pub crt0_sha256: String,
    pub smslib_sha256: String,
    pub psglib_sha256: String,
}

pub fn identity(toolchain: &SmsToolchain) -> Result<ToolchainIdentity, String> {
    let digest = |path: PathBuf| {
        fs::read(&path)
            .map(|bytes| crate::core::rom_mastering::sha256_hex(&bytes))
            .map_err(|error| format!("{}: {error}", path.display()))
    };
    let version = std::process::Command::new(toolchain.sdcc())
        .arg("--version")
        .output()
        .map_err(|error| format!("SDCC indisponível: {error}"))?;
    Ok(ToolchainIdentity {
        sdcc_version: String::from_utf8_lossy(&version.stdout)
            .lines()
            .next()
            .unwrap_or_default()
            .to_string(),
        sdcc_sha256: digest(toolchain.sdcc())?,
        makesms_sha256: digest(toolchain.makesms())?,
        crt0_sha256: digest(toolchain.crt0())?,
        smslib_sha256: digest(toolchain.smslib())?,
        psglib_sha256: digest(toolchain.psglib())?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture() -> (PathBuf, SmsToolchain) {
        let root = std::env::temp_dir().join(format!(
            "rds-sms-plan-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("inc")).unwrap();
        fs::create_dir_all(root.join("data/banks")).unwrap();
        fs::write(root.join("src/main.c"), "void main(void){}").unwrap();
        fs::write(root.join("src/arena.c"), "int a;").unwrap();
        fs::write(root.join("src/notes.txt"), "").unwrap();
        fs::write(root.join("data/banks/art.bin"), [0u8; 4]).unwrap();
        let toolchain = SmsToolchain {
            sdcc_home: PathBuf::from("/sdk/sdcc"),
            devkitsms: PathBuf::from("/sdk/devkitsms"),
        };
        (root, toolchain)
    }

    #[test]
    fn windows_preprocessor_is_private_to_the_sdcc_child() {
        let (root, _) = fixture();
        let bin = root.join("SDCC 4.6/bin");
        fs::create_dir_all(&bin).unwrap();
        let mut child = std::process::Command::new(bin.join("sdcc.exe"));
        assert!(windows_sdcc_environment(&mut child, &bin).is_err());
        fs::write(bin.join("cc1"), []).unwrap();
        windows_sdcc_environment(&mut child, &bin).unwrap();
        let vars: std::collections::HashMap<_, _> = child.get_envs().collect();
        for key in ["COMPILER_PATH", "PATH"] {
            assert_eq!(vars[std::ffi::OsStr::new(key)], Some(bin.as_os_str()));
        }
        assert_eq!(
            vars[std::ffi::OsStr::new("GCC_EXEC_PREFIX")],
            Some(bin.join("").as_os_str())
        );
        let pack = build_command(root.join("makesms.exe").as_os_str()).unwrap();
        assert_eq!(pack.get_envs().count(), 0);
        fs::remove_dir_all(root).unwrap();
    }

    fn manifest() -> Value {
        json!({ "toolchain": {
            "defines": { "RDS_P2_START_X": 176, "MOF_DUEL_HOLD": 6 },
            "include_dirs": ["data/banks"],
            "code_size_sources": ["src/arena.c"],
            "mapper_code_banks": { "SMSBANK_RULES": 37, "SMSBANK_MAGIC": 38 },
            "makesms_extra": ["-pp", "-mbank", "data/banks/art.bin:0:20:39"]
        }})
    }

    fn text(command: &[OsString]) -> Vec<String> {
        command
            .iter()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn plans_compile_link_and_pack_in_the_devkitsms_order() {
        let (root, toolchain) = fixture();
        let plan = plan(
            &toolchain,
            &root,
            &manifest(),
            "Duelo Aurora",
            Path::new("out/rds"),
        )
        .unwrap();
        assert_eq!(plan.commands.len(), 4);
        let arena = text(&plan.commands[0]);
        assert_eq!(&arena[1..4], ["-c", "-mz80", "-o"]);
        assert_eq!(Path::new(&arena[4]), Path::new("out/rds/obj/arena.rel"));
        assert_eq!(&arena[5..7], ["-DMOF_DUEL_HOLD=6", "-DRDS_P2_START_X=176"]);
        assert_eq!(arena[7], "--opt-code-size");
        assert_eq!(Path::new(arena.last().unwrap()), Path::new("src/arena.c"));
        assert!(!text(&plan.commands[1]).contains(&"--opt-code-size".to_string()));
        let link = text(&plan.commands[2]);
        assert_eq!(link[1], "-o");
        assert_eq!(
            Path::new(&link[2]),
            Path::new("out/rds/obj/Duelo Aurora.ihx")
        );
        assert_eq!(
            &link[3..7],
            ["-mz80", "--no-std-crt0", "--data-loc", "0xC000"]
        );
        assert_eq!(
            &link[7..9],
            [
                "-Wl-b_SMSBANK_MAGIC=0x268000",
                "-Wl-b_SMSBANK_RULES=0x258000"
            ]
        );
        assert_eq!(
            Path::new(&link[9]),
            Path::new("/sdk/devkitsms/crt0/crt0_sms.rel")
        );
        assert_eq!(Path::new(&link[10]), Path::new("out/rds/obj/arena.rel"));
        assert_eq!(Path::new(&link[11]), Path::new("out/rds/obj/main.rel"));
        let libraries = &link[link.len() - 2..];
        assert_eq!(
            Path::new(&libraries[0]),
            Path::new("/sdk/devkitsms/SMSlib/SMSlib.lib")
        );
        assert_eq!(
            Path::new(&libraries[1]),
            Path::new("/sdk/devkitsms/PSGlib/PSGlib.lib")
        );
        let pack = text(&plan.commands[3]);
        assert_eq!(&pack[1..4], ["-pp", "-mbank", "data/banks/art.bin:0:20:39"]);
        assert_eq!(pack.len(), 6);
        assert_eq!(
            Path::new(&pack[4]),
            Path::new("out/rds/obj/Duelo Aurora.ihx")
        );
        assert_eq!(
            Path::new(&pack[5]),
            Path::new("out/rds/rom/Duelo Aurora.sms")
        );
        assert_eq!(plan.padding.as_deref(), Some("-pp"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn refuses_unsafe_or_ambiguous_manifest_options() {
        let (root, toolchain) = fixture();
        let mut bad = manifest();
        bad["toolchain"]["defines"]["lower"] = json!(1);
        assert!(plan(&toolchain, &root, &bad, "x", Path::new("o")).is_err());
        let mut bad = manifest();
        bad["toolchain"]["include_dirs"] = json!(["../fora"]);
        assert!(plan(&toolchain, &root, &bad, "x", Path::new("o"))
            .unwrap_err()
            .contains("dentro do projeto"));
        let mut bad = manifest();
        bad["toolchain"]["mapper_code_banks"]["SMSBANK_ART"] = json!(39);
        assert!(plan(&toolchain, &root, &bad, "x", Path::new("o"))
            .unwrap_err()
            .contains("dois donos"));
        let mut bad = manifest();
        bad["toolchain"]["makesms_extra"] = json!(["-pp", "-pm"]);
        assert!(plan(&toolchain, &root, &bad, "x", Path::new("o")).is_err());
        let mut bad = manifest();
        bad["toolchain"]["makesms_extra"] = json!(["-x", "1"]);
        assert!(plan(&toolchain, &root, &bad, "x", Path::new("o"))
            .unwrap_err()
            .contains("custódia"));
        assert!(plan(&toolchain, &root, &manifest(), "../x", Path::new("o")).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn verifies_named_code_areas_in_the_linker_map() {
        let banks = vec![("SMSBANK_MAGIC".to_string(), 38u8)];
        let map = "_CODE 00000200 00002000 =    8192. bytes (REL,CON)\n_SMSBANK_MAGIC 00268000 00001F00 =    7936. bytes (REL,CON)\n";
        assert!(verify_code_bank_map(map, &banks).is_ok());
        assert!(verify_code_bank_map(&map.replace("00268000", "00258000"), &banks).is_err());
        assert!(verify_code_bank_map(&map.replace("00001F00", "00004001"), &banks).is_err());
        assert!(verify_padding(1_048_576, Some("-pp")).is_ok());
        assert!(verify_padding(3 * 16_384, Some("-pp")).is_err());
        assert!(verify_padding(3 * 16_384, None).is_ok());
    }
}
