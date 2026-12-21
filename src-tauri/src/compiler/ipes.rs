//! Experimental portable track. Resolve every UGDM room and its graph before
//! staging anything in the target SDK. Page layout is shared by the emitters.
use super::ast_generator::{generate_ast, LogicBoolExpr, LogicMathExpr, LogicOp};
use super::ipes_art::{Atlas, Bank, Vdp, BANK};
use super::{platform_support, sms_emitter, wind_runtime};
use crate::core::project_mgr::{ipes as kit, load_scene, resolve_prefabs, WIND_HERO, WIND_POSES};
use crate::hardware::{md_profile, sms_profile, snes_profile};
use crate::ugdm::entities::{Project, Scene};
use image::{
    imageops::{crop_imm, overlay},
    RgbaImage,
};
use std::{fs, path::Path};

pub(crate) struct Game {
    pub source: String,
    pub pages: Vec<Bank>,
    pub resources: String,
}

pub(crate) fn enabled(project: &Project) -> bool {
    project
        .template_metadata
        .as_ref()
        .is_some_and(|m| m.source_kind == "builtin" && m.template_id == kit::ID)
}

fn png(name: &str) -> Result<RgbaImage, String> {
    kit::png(name).map_err(|e| e.to_string())
}

fn picture(root: &Path, asset: &str, w: u32, h: u32) -> Result<RgbaImage, String> {
    let path = root
        .join(super::build_orch::sanitize_relative_asset_path(asset)?)
        .canonicalize()
        .map_err(|_| format!("PNG ausente · {asset}"))?;
    if !path.starts_with(root) || !path.is_file() {
        return Err("Use uma imagem dentro do projeto.".into());
    }
    let mut reader = image::ImageReader::open(path).map_err(|e| e.to_string())?;
    reader.set_format(image::ImageFormat::Png);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(w);
    limits.max_image_height = Some(h);
    limits.max_alloc = Some(4 * 1024 * 1024);
    reader.limits(limits);
    let error = || format!("Use um PNG {w} × {h} · {asset}");
    let im = reader.decode().map_err(|_| error())?.into_rgba8();
    if im.dimensions() != (w, h) {
        return Err(error());
    }
    Ok(im)
}

fn controls(ops: &[LogicOp], key: &str, out: &mut [u8; 3]) -> Result<(), String> {
    for op in ops {
        match op {
            LogicOp::SourceMapped{op,node_id,..}=>controls(std::slice::from_ref(op.as_ref()),key,out)
                .map_err(|e|format!("{node_id} · {e}"))?,
            LogicOp::ConditionBool{condition,if_true,if_false} if if_false.is_empty()=>{
                let next=match condition {
                    LogicBoolExpr::Input{button,pad,pressed} if pad=="JOY_1" && key.is_empty() && *pressed==(button=="BUTTON_B")=>button.as_str(),
                    LogicBoolExpr::Grounded{var_name} if var_name=="spr_saci"&&key=="BUTTON_B"=>"jump",
                    _=>return Err("Use Direita/Esquerda mantidas ou B pressionado e No chão.".into()),
                };
                controls(if_true,next,out)?;
            }
            LogicOp::MoveSprite{target_var,dx,dy:0,face:false} if target_var=="spr_saci"=>{
                let i=match (key,*dx) {
                    ("BUTTON_LEFT",-6..=-1)=>0,("BUTTON_RIGHT",1..=6)=>1,
                    _=>return Err("O passo do Saci deve ter de 1 a 6 px no sentido do botão.".into()),
                };
                out[i]=dx.unsigned_abs() as u8;
            }
            LogicOp::SetVelocity{target_name,vx:LogicMathExpr::Literal(0),vy:LogicMathExpr::Literal(vy),..}
                if key=="jump" && target_name=="saci" && (-160..=-32).contains(vy)=>out[2]=(-vy) as u8,
            _=>return Err("Regra incompatível com esta fase experimental. Preserve os ramos de deslocamento e salto.".into())
        }
    }
    Ok(())
}

pub(crate) fn geometry(scene: &Scene) -> Result<[u8; 32], String> {
    let map = scene
        .collision_map
        .as_ref()
        .ok_or("O Vale precisa do piso de colisão.")?;
    if (
        map.tile_width,
        map.tile_height,
        map.width,
        map.height,
        map.data.len(),
    ) != (8, 8, 32, 24, 768)
        || !map.materials.is_empty()
    {
        return Err("Use uma grade 32 × 24 de 8 px sem materiais.".into());
    }
    let mut tops = [0; 32];
    for (x, y) in tops.iter_mut().enumerate() {
        for row in 0..24 {
            match (map.data[row * 32 + x], *y) {
                (1, 0) if row >= 8 => *y = row as u8 * 8,
                (0, 0) | (1, 64..=184) => (),
                _ => {
                    return Err(format!(
                    "Coluna {} · pinte o chão até a base e use galhos para plataformas suspensas.",
                    x + 1
                ))
                }
            }
        }
    }
    Ok(tops)
}

fn pair(table: &mut [u8], i: usize, x: u32, y: u32) {
    table[i] = x as u8;
    table[i + 1] = y as u8;
}

// Room byte 72 is the Mode 4 flower sprite mask. Only reuse slots in
// rooms where the butterfly excludes impact sprites and there is no foe,
// raft or victory sequence. The hero can occupy four positions on any
// line. Clouds and rain end before line 56. Reserve the full butterfly arc.
fn flower_mask(n: usize, row: &[u8], flowers: &[(u32, RgbaImage)]) -> u8 {
    if n == 15 || row[17] != 0 || row[21] != 0 || row[39] == 0 {
        return 0;
    }
    let mut budget = [4u8; 192];
    budget[..56].fill(0);
    let y = usize::from(row[39]);
    for free in &mut budget[y - 8..(y + 24).min(192)] {
        *free = free.saturating_sub(2);
    }
    let mut best = (0, 0);
    'masks: for mask in 1u8..(1 << flowers.len()) {
        let mut spare = budget;
        let mut gain = 0u32;
        for (i, (error, _)) in flowers.iter().enumerate() {
            if mask & (1 << i) == 0 {
                continue;
            }
            let y = usize::from(row[8 + i * 2]);
            for free in &mut spare[y..y + 16] {
                if *free < 2 {
                    continue 'masks;
                }
                *free -= 2;
            }
            gain += error;
        }
        if gain > best.0 {
            best = (gain, mask);
        }
    }
    best.1
}

fn compose(
    root: &Path,
    project: &Project,
    scene: &Scene,
    n: usize,
    vdp: Vdp,
) -> Result<(Atlas, [u8; 73]), String> {
    let mut row = [0u8; 73];
    row[40..72].copy_from_slice(&geometry(scene)?);
    let ast = generate_ast(project, scene);
    let mut input = [0; 3];
    for script in &ast.logic_scripts {
        controls(&script.ops, "", &mut input)?;
    }
    if input.contains(&0) {
        return Err("Conecte os três ramos do Saci em Nós · esquerda, direita e salto.".into());
    }
    row[2..5].copy_from_slice(&input);
    let pal = |slot| sms_emitter::palette_bytes(scene, slot, [0; 16]).map_err(|v| v.join(", "));
    let mut atlas = Atlas::new(vdp, [pal(1)?, pal(0)?]);
    let mut layers = scene
        .entities
        .iter()
        .filter_map(|e| e.components.tilemap.as_ref().map(|m| (e, m)));
    let (layer, map) = layers.next().ok_or("O cenário foi removido.")?;
    if layers.next().is_some()
        || !map.cells.is_empty()
        || (
            layer.transform.x,
            layer.transform.y,
            map.scroll_x,
            map.scroll_y,
        ) != (0, 0, 0, 0)
        || map.pattern_height == Some(16)
        || !scene.background_layers.is_empty()
        || scene.retrofx.is_some()
    {
        return Err("Este modelo usa um cenário fixo de 256 × 192 com padrões de 8 px.".into());
    }
    let mut stage = picture(root, &map.tileset, 256, 192)?;
    let mut actors = Vec::new();
    let mut branches = 0;
    for e in &scene.entities {
        let Some(sprite) = &e.components.sprite else {
            continue;
        };
        let id = &e.entity_id;
        let kind = id.split('_').next().unwrap_or("");
        let mut x = e.transform.x;
        let mut y = e.transform.y;
        if kind == "saci" {
            let g = e
                .components
                .physics
                .as_ref()
                .filter(|p| p.gravity)
                .ok_or("Ative a gravidade do Saci.")?
                .gravity_strength;
            if !(4..=32).contains(&g)
                || !(0..=224).contains(&x)
                || !(16..=136).contains(&y)
                || sprite.asset != WIND_HERO
                || (sprite.frame_width, sprite.frame_height) != (32, 48)
            {
                return Err("Saci · preserve a folha de 32 × 48, a posição na área jogável e gravidade entre 4 e 32.".into());
            }
            pair(&mut row, 0, x as u32, y as u32);
            row[5] = g as u8;
            continue;
        }
        let frames = if matches!(
            kind,
            "flor" | "morfo" | "tatu" | "bromelia" | "arara" | "mola"
        ) {
            4
        } else {
            1
        };
        let (width, height) = png(kind)?.dimensions();
        let (w, h) = (width / frames, height);
        if (sprite.frame_width, sprite.frame_height) != (w, h)
            || sprite.palette_slot != 0
            || sprite.pivot.is_some()
            || !sprite.commands.is_empty()
        {
            return Err(format!("{id} · mantenha a célula original na paleta 0."));
        }
        let im = picture(root, &sprite.asset, width, height)?;
        if matches!(kind, "flor" | "marco" | "mola" | "peneira" | "goiaba") {
            x = (x + 4) & !7;
            y = (y + 4) & !7;
        }
        if x < 0
            || y < 16
            || x > 255
            || y > 191
            || (kind != "galho" && x + w as i32 > 256)
            || y + h as i32 > 192
        {
            return Err(format!("{id} está fora da área jogável."));
        }
        if matches!(kind, "galho" | "portal" | "espinhos" | "biruta" | "placa") {
            overlay(&mut stage, &im, x.into(), y.into());
        }
        actors.push((kind, x as u32, y as u32, im));
    }
    if row[5] == 0 {
        return Err("A cena precisa do Saci.".into());
    }
    atlas.stage(&stage);
    let mut flowers = Vec::new();
    let mut occupied = [false; 768];
    for (kind, x, y, im) in actors {
        if matches!(kind, "flor" | "marco" | "mola" | "peneira" | "goiaba") {
            for j in 0..im.height() / 8 {
                let w = if kind == "flor" || kind == "mola" {
                    im.width() / 4
                } else {
                    im.width()
                };
                for i in 0..w / 8 {
                    let index = ((y / 8 + j) * 32 + x / 8 + i) as usize;
                    if std::mem::replace(&mut occupied[index], true) {
                        return Err(format!("Sobreposição de itens na grade · {kind}"));
                    }
                }
            }
        }
        match kind {
            "flor" if row[6] < 5 => {
                let i = row[6] as usize;
                pair(&mut row, 7 + i * 2, x, y);
                row[6] += 1;
                let mut frames = Vec::new();
                let base = crop_imm(&stage, x, y, 16, 16).to_image();
                atlas.uncovered(20 * i + 16, 4 * i, &base);
                for phase in 0..4 {
                    let mut tile = base.clone();
                    overlay(
                        &mut tile,
                        &crop_imm(&im, phase * 16, 0, 16, 16).to_image(),
                        0,
                        0,
                    );
                    frames.push(tile);
                }
                let error = atlas.composite((x, y), i * 4, i * 20, 4, &frames);
                flowers.push((error, im));
            }
            "arara" | "bromelia" | "tatu" if row[17] == 0 => {
                row[17] = match kind {
                    "tatu" => 1,
                    "arara" => 2,
                    _ => 3,
                };
                pair(&mut row, 18, x, y);
                atlas.fx(154, &im, 1, 4);
            }
            "balsa" if row[21] == 0 && (24..=184).contains(&x) => {
                pair(&mut row, 20, x, y);
                atlas.fx(218, &im, 1, 1);
            }
            "peneira" | "goiaba" if row[22] == 0 => {
                row[22] = if kind == "peneira" { 1 } else { 2 };
                pair(&mut row, 23, x, y);
                let s = im.width();
                let mut tile = crop_imm(&stage, x, y, s, s).to_image();
                atlas.uncovered(402, if kind == "goiaba" { 53 } else { 41 }, &tile);
                overlay(&mut tile, &im, 0, 0);
                atlas.composite(
                    (x, y),
                    if kind == "goiaba" { 53 } else { 41 },
                    392,
                    0,
                    &[tile],
                );
            }
            "marco" | "mola" if row[25] == 0 => {
                let spring = kind == "mola";
                row[25] = if spring { 1 } else { 2 };
                pair(&mut row, 26, x, y);
                let (w, h) = if spring { (40, 16) } else { (24, 32) };
                let mut frames = Vec::new();
                for phase in 0..if spring { 4 } else { 2 } {
                    let mut tile = crop_imm(&stage, x, y, w, h).to_image();
                    let art = if !spring && phase == 1 {
                        png("salvo")?
                    } else {
                        crop_imm(&im, w * phase, 0, w, h).to_image()
                    };
                    overlay(&mut tile, &art, 0, 0);
                    frames.push(tile);
                }
                atlas.composite((x, y), 41, 342, 12, &frames);
            }
            "portal" if n == 15 => {
                row[25] = 3;
                pair(&mut row, 26, x + 48, y + 64);
            }
            "espinhos" if row[31] == 0 => {
                let j = if row[29] == 0 { 28 } else { 30 };
                pair(&mut row, j, x, y);
            }
            "galho" if branches < 3 => {
                pair(&mut row, 32 + 2 * branches, x, y + 4);
                branches += 1;
            }
            "morfo" if row[39] == 0 => {
                pair(&mut row, 38, x, y);
                atlas.fx(231, &im, 1, 4);
            }
            "biruta" | "placa" => (),
            _ => {
                return Err(format!(
                    "{kind} · peça ou quantidade incompatível com esta sala."
                ))
            }
        }
    }
    if (row[22] == 1 && row[25] != 0) || (row[39] > 0 && row[17] != 0) || (n == 15 && row[25] != 3)
    {
        return Err("A composição excede as faixas de animação ou falta o portal final.".into());
    }
    if vdp == Vdp::Mode4 {
        row[72] = flower_mask(n, &row, &flowers);
        for (i, (_, im)) in flowers.iter().enumerate() {
            if row[72] & (1 << i) != 0 {
                atlas.fx(i * 20, im, 1, 4);
            }
        }
    }
    scenery(&mut atlas, &stage, n)?;
    atlas.finish();
    Ok((atlas, row))
}

fn scenery(a: &mut Atlas, bg: &RgbaImage, n: usize) -> Result<(), String> {
    for (name, index, frames) in [("numeros", 100, 10), ("vida", 110, 2), ("energia", 118, 6)] {
        let mut sheet = png(name)?;
        for pixel in sheet.pixels_mut() {
            if pixel[3] == 0 {
                *pixel = image::Rgba([0, 0, 0, 255]);
            }
        }
        a.fx(index, &sheet, 1, frames);
    }
    a.bind(120, 8, 3, 1, 20, 1);
    a.bind(200, 8, 6, 1, 23, 1);
    for i in 0..3 {
        a.bind(16 + 16 * i, 0, 2, 2, 29 + 4 * i as usize, 1);
    }
    a.fx(230, &png("semente")?, 1, 1);
    a.fx(247, &png("impacto")?, 1, 1);
    a.fx(256, &png("po")?, 1, 1);
    a.fx(
        260,
        &image::load_from_memory(include_bytes!("../../../data/saci_do_vento/vale_nuvem.png"))
            .map_err(|e| e.to_string())?
            .into_rgba8(),
        1,
        1,
    );
    a.fx(268, &png("chuva")?, 1, 1);
    // Patches live in private patterns, so changing a cascade cannot move
    // an unrelated block which happened to share a pattern after reduction.
    if n == 1 {
        a.bind(64, 88, 1, 4, 56, 0);
        a.fx(270, &png("queda")?, 0, 4);
    } else if n == 15 {
        let light = png("lampejo")?;
        a.bind(96, 128, 3, 1, 56, 0);
        for p in 0..4 {
            a.patch(270 + p * 4, &light, (24 * p as u32, 8), (24, 8), 0);
        }
    } else if matches!(n, 11 | 14) {
        for x in (88..if n == 11 { 184 } else { 160 }).step_by(16) {
            a.bind(x, 184, 2, 1, 56, 1);
        }
        let waves = png("ondas")?;
        for p in 0..4 {
            a.patch(270 + p * 4, &waves, (16 * p as u32, 0), (16, 8), 1);
        }
    }
    // Breathe life into the heliconia nearest the player, preserving its
    // actual background in the uncovered pixels of the transparent sheet.
    let (x, y) = match n {
        1 => (208, 144),
        2 | 5 | 13 => (16, 144),
        3 | 6 | 7 | 8 => (216, 144),
        4 => (192, 144),
        10 => (216, 104),
        11 => (224, 120),
        12 => (0, 120),
        15 => (0, 136),
        _ => (0, 144),
    };
    let leaves = png("heliconia_brisa")?;
    let mut frames = Vec::new();
    for p in 0..6 {
        let mut strip = crop_imm(bg, x, y, 16, 16).to_image();
        overlay(
            &mut strip,
            &crop_imm(&leaves, p * 40 + 8, 0, 16, 16).to_image(),
            0,
            0,
        );
        frames.push(strip);
    }
    a.composite((x, y), 60, 286, 4, &frames);
    Ok(())
}

pub(crate) fn objects(scene: &Scene, target: &str) -> Scene {
    let mut physical = scene.clone();
    physical.entities.retain(|e| {
        !matches!(
            e.entity_id.split('_').next(),
            Some(
                "flor"
                    | "galho"
                    | "marco"
                    | "mola"
                    | "peneira"
                    | "goiaba"
                    | "portal"
                    | "placa"
                    | "espinhos"
                    | "biruta"
            )
        )
    });
    if target == "sms" {
        // Generic metadata counts 8x16 pairs. Round a last 8px row up
        // for a conservative estimate. The actual SAT uses 8x8 mode.
        for sp in physical
            .entities
            .iter_mut()
            .filter_map(|e| e.components.sprite.as_mut())
        {
            if sp.frame_height == 24 {
                sp.frame_height = 32;
            }
        }
    }
    physical
}

pub(crate) fn compile(root: &Path, project: &Project, target: &str) -> Result<Game, String> {
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let vdp = match target {
        "sms" => Vdp::Mode4,
        "snes" => Vdp::Mode1,
        "megadrive" => Vdp::H32,
        _ => return Err("Alvo inválido".into()),
    };
    let start = (1..=kit::COUNT)
        .find(|&i| kit::scene_path(i) == project.entry_scene)
        .ok_or("Escolha uma das quinze cenas do Vale para começar.")?;
    let mut pages = Vec::new();
    let mut table = Vec::new();
    for n in 1..=kit::COUNT {
        let path = kit::scene_path(n);
        let scene = load_scene(&root, &path)
            .and_then(|s| resolve_prefabs(&root, &s))
            .map_err(|e| format!("{path} · {e}"))?;
        if let Some(issue) = platform_support::scene_support_issues(target, &scene).first() {
            return Err(format!("{path} · {} · {}", issue.node_id, issue.reason));
        }
        let hardware = objects(&scene, target);
        let fatal = match vdp {
            Vdp::Mode4 => sms_profile::validate_scene(&hardware)
                .into_iter()
                .find(|e| e.is_fatal)
                .map(|e| e.message),
            Vdp::Mode1 => snes_profile::validate_scene_with_source_kind(&hardware, Some("builtin"))
                .into_iter()
                .find(|e| e.is_fatal)
                .map(|e| e.message),
            Vdp::H32 => md_profile::validate_scene_with_video(
                &hardware,
                Some("builtin"),
                md_profile::MdVideoProfile::for_project(project),
                Some(&root),
            )
            .into_iter()
            .find(|e| e.is_fatal)
            .map(|e| e.message),
        };
        if let Some(msg) = fatal {
            return Err(format!("{path} · {msg}"));
        }
        let (a, row) =
            compose(&root, project, &scene, n, vdp).map_err(|e| format!("{path} · {e}"))?;
        if n == 1 {
            let hero = picture(&root, WIND_HERO, WIND_POSES * 32, 48)?;
            for bytes in a.strip(&hero, 1, WIND_POSES).chunks(21 * 768) {
                let mut page = vec![0; BANK];
                page[..bytes.len()].copy_from_slice(bytes);
                pages.push(page);
            }
        }
        pages.extend(a.pages);
        table.push(format!("{{{}}}", row.map(|v| v.to_string()).join(",")));
    }
    let mut resources = String::new();
    let mut source = format!(
        "#define START_ROOM {}\n#define BASE {}\n",
        start - 1,
        if vdp == Vdp::Mode4 { 304 } else { 768 }
    );
    match vdp {
        Vdp::Mode4 => source.push_str(include_str!("ipes_sms.c")),
        Vdp::H32 => {
            resources.push_str("BIN ipes_data \"ipes.bin\" 4\n");
            source.push_str(include_str!("ipes_md.c"));
        }
        Vdp::Mode1 => {
            resources.push_str(".include \"hdr.asm\"\n");
            source.push_str("#include <snes.h>\n");
            for i in 0..pages.len() {
                source.push_str(&format!("extern u8 ip{i};\n"));
                resources.push_str(&format!(
                    ".section \"ipes{i}\" superfree\nip{i}:\n.incbin \"src/ip{i}.bin\"\n.ends\n"
                ));
            }
            source.push_str("static u8 *find_page(u8 i) {\n");
            for i in 0..pages.len() {
                source.push_str(&format!("if(i=={i}) return &ip{i};\n"));
            }
            source.push_str("return &ip0;\n}\n");
            source.push_str(include_str!("ipes_snes.c"));
        }
    }
    source.push_str(&format!(
        "\nstatic const unsigned char rooms[15][73]={{\n{}\n}};\n",
        table.join(",\n")
    ));
    source.push_str(include_str!("ipes_state.c"));
    source.push_str(wind_runtime::CODE);
    source.push_str(include_str!("ipes_level.c"));
    Ok(Game {
        source,
        pages,
        resources,
    })
}

impl Game {
    pub fn write_pages(&self, root: &Path, snes: bool) -> Result<(), String> {
        if snes {
            for (i, page) in self.pages.iter().enumerate() {
                fs::write(root.join(format!("src/ip{i}.bin")), page).map_err(|e| e.to_string())?;
            }
        } else {
            fs::write(root.join("res/ipes.bin"), self.pages.concat()).map_err(|e| e.to_string())?;
        }
        Ok(())
    }
}
