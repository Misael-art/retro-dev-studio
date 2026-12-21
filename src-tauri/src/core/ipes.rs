//! Vale dos Ipês. The kit is a seed, never an external build dependency.
//! Each stop is a regular saved scene with its own graph, images and collision grid.
use super::*;
use image::imageops::{crop_imm, overlay};

pub(crate) const ID: &str = "saci_vale_dos_ipes";
pub(crate) const COUNT: usize = 15;

#[derive(serde::Deserialize)]
struct Montage {
    screens: Vec<Room>,
}

#[derive(serde::Deserialize)]
struct Room {
    screen: usize,
    act: usize,
    title: String,
    painting: (String, u32),
    ground: Vec<(u32, Option<u32>, u32)>,
    layers: Vec<(u8, String, i32, i32, u32)>,
}

macro_rules! artwork {
    ($($name:literal),*) => {
        pub(crate) fn art(name: &str) -> Result<&'static [u8], LoadError> {
            match name {
                $($name => Ok(include_bytes!(concat!("../../../data/saci_do_vento/ipes/", $name, ".png"))),)*
                _ => Err(LoadError(format!("Peça desconhecida do Vale dos Ipês · {name}"))),
            }
        }
    };
}

artwork!(
    "vida",
    "energia",
    "arara",
    "arcos",
    "ato1",
    "ato3",
    "ato4",
    "balsa",
    "barro",
    "basalto",
    "biruta",
    "bromelia",
    "chuva",
    "cipo",
    "espinhos",
    "faixa",
    "flor",
    "galho",
    "goiaba",
    "heliconia",
    "heliconia_brisa",
    "impacto",
    "ipe",
    "lampejo",
    "marco",
    "mola",
    "morfo",
    "numeros",
    "ondas",
    "panorama1",
    "panorama2",
    "panorama3",
    "panorama4",
    "peneira",
    "placa",
    "po",
    "portal",
    "queda",
    "raiz",
    "ruina",
    "salvo",
    "semente",
    "tatu"
);

pub(crate) fn png(name: &str) -> Result<RgbaImage, LoadError> {
    image::load_from_memory(art(name)?)
        .map(|im| im.into_rgba8())
        .map_err(|e| LoadError(e.to_string()))
}

pub(crate) fn scene_path(n: usize) -> String {
    if n == 1 {
        DEFAULT_ENTRY_SCENE.into()
    } else {
        format!("scenes/ipes_{n:02}.json")
    }
}

const COLORS: [&[u8; 16]; 4] = [
    include_bytes!("../../../data/saci_do_vento/ipes/ato1.cram"),
    include_bytes!("../../../data/saci_do_vento/ipes/ato2.cram"),
    include_bytes!("../../../data/saci_do_vento/ipes/ato3.cram"),
    include_bytes!("../../../data/saci_do_vento/ipes/ato4.cram"),
];

pub(crate) fn seed(root: &Path) -> Result<Scene, LoadError> {
    let mut project = load_project(root)?;
    project.settings.video_width = Some(256);
    save_project(root, &project)?;
    write_project_bytes(root, WIND_HERO, VALE_SHEETS[0].1)?;
    let layout: Montage = serde_json::from_str(include_str!(
        "../../../data/saci_do_vento/ipes/montagem.json"
    ))
    .map_err(|e| LoadError(e.to_string()))?;
    for room in layout.screens {
        room.write(root)?;
    }
    load_scene(root, DEFAULT_ENTRY_SCENE)
}

impl Room {
    fn write(self, root: &Path) -> Result<(), LoadError> {
        let n = self.screen;
        let act = self.act - 1;
        let mut scene = saci_do_vento_scene();
        scene.entities.retain(|e| e.entity_id == "saci");
        add_saci_portable_stage(&mut scene)?;
        if n > 1 {
            scene.scene_id = format!("ipes_{n:02}");
        }
        let chapter = ["Nascente", "Entre as copas", "Tormenta", "Poente"][act];
        scene.display_name = Some(format!("{n:02} · {chapter} · {}", self.title));
        scene.palettes[0].colors = sms_palette_hex(&WIND_OBJ);
        scene.palettes[1].colors = sms_palette_hex(COLORS[act]);
        let mut bg = RgbaImage::new(256, 192);
        let (painting, x) = self.painting;
        overlay(
            &mut bg,
            &crop_imm(&png(&painting)?, x, 0, 256, 176).to_image(),
            0,
            16,
        );
        let mut grid = CollisionMap::empty(8, 8, 32, 24);
        let soil = png(["barro", "ruina", "basalto", "barro"][act])?;
        let hero = &mut scene.entities[0];
        hero.transform = Transform {
            x: if n == 1 { 32 } else { 4 },
            y: self.ground[0].1.unwrap_or(168) as i32 - 48,
        };
        let sprite = hero.components.sprite.as_mut().unwrap();
        sprite.asset = WIND_HERO.into();
        sprite.animations = BTreeMap::from([(
            "vento".into(),
            saci_motion(&(0..WIND_POSES).collect::<Vec<_>>(), 30),
        )]);
        let mut counts = BTreeMap::new();
        for (layer, key, mut x, mut y, _) in self.layers {
            let name = key.split_once(':').unwrap().1;
            if layer == 0 && name != "portal" {
                overlay(&mut bg, &png(name)?, x.into(), y.into());
                continue;
            }
            if name == "ondas" {
                overlay(
                    &mut bg,
                    &crop_imm(&png(name)?, 0, 0, 16, 8).to_image(),
                    x.into(),
                    y.into(),
                );
                continue;
            }
            // The live emitter positions the shot, rain, leaves and foam.
            let (name, label, frames) = match name {
                "flor" => ("flor", "Flor de ipê", 4),
                "morfo" => ("morfo", "Borboleta-morfo", 4),
                "tatu" => ("tatu", "Tatu", 4),
                "arara" => ("arara", "Arara-azul", 4),
                "bromelia" => ("bromelia", "Bromélia", 4),
                "balsa" => ("balsa", "Balsa de bambu", 1),
                "mola" => ("mola", "Cogumelo elástico", 4),
                "galho" => ("galho", "Galho", 1),
                "salvo" => ("marco", "Marco da clareira", 1),
                "goiaba" => ("goiaba", "Goiaba", 1),
                "peneira" => ("peneira", "Peneira secreta", 1),
                "espinhos" => ("espinhos", "Espinhos", 1),
                "biruta" => ("biruta", "Biruta", 1),
                "portal" => ("portal", "Portal do sol", 1),
                "placa" => ("placa", "Saída", 1),
                _ => continue,
            };
            let sheet = png(name)?;
            let path = format!("assets/sprites/ipes_{name}.png");
            let count = counts.entry(name).or_insert(0);
            *count += 1;
            if *count == 1 {
                write_project_bytes(root, &path, art(name)?)?;
            }
            if matches!(name, "flor" | "mola" | "marco" | "peneira" | "goiaba") {
                x = (x + 4) & !7;
                y = (y + 4) & !7;
            }
            let mut entity = saci_sprite(
                &format!("{name}_{count}"),
                label,
                &path,
                x,
                y,
                sheet.width() / frames,
                sheet.height(),
            );
            if frames > 1 {
                entity
                    .components
                    .sprite
                    .as_mut()
                    .unwrap()
                    .animations
                    .insert(
                        "ciclo".into(),
                        saci_motion(&(0..frames).collect::<Vec<_>>(), 10),
                    );
            }
            scene.entities.push(entity);
        }
        for (x0, top, w) in self.ground {
            let Some(top) = top else { continue };
            for y in top..192 {
                let line = if y - top < 32 {
                    y - top
                } else {
                    16 + (y - top) % 16
                };
                for x in x0..x0 + w {
                    bg.put_pixel(x, y, *soil.get_pixel(x % 64, line));
                    grid.data[((y / 8) * 32 + x / 8) as usize] = 1;
                }
            }
        }
        let mut bar = png("faixa")?;
        for y in 0..16 {
            for x in (8..64).chain(200..256) {
                bar.put_pixel(x, y, image::Rgba([0, 0, 0, 255]));
            }
        }
        for i in 0..3 {
            overlay(
                &mut bar,
                &crop_imm(&png("vida")?, 0, 0, 16, 16).to_image(),
                16 + i * 16,
                0,
            );
            overlay(
                &mut bar,
                &crop_imm(&png("numeros")?, 0, 0, 8, 8).to_image(),
                120 + i * 8,
                8,
            );
        }
        overlay(
            &mut bar,
            &crop_imm(&png("energia")?, 240, 0, 48, 8).to_image(),
            200,
            8,
        );
        overlay(&mut bg, &bar, 0, 0);
        scene.collision_map = Some(grid);
        let path = format!("assets/tilesets/ipes_{n:02}.png");
        let mut data = std::io::Cursor::new(Vec::new());
        bg.write_to(&mut data, image::ImageFormat::Png)
            .map_err(|e| LoadError(e.to_string()))?;
        write_project_bytes(root, &path, data.get_ref())?;
        scene.entities[1]
            .components
            .tilemap
            .as_mut()
            .unwrap()
            .tileset = path;
        validate_scene(&scene)?;
        save_scene(root, &scene_path(n), &scene)
    }
}
