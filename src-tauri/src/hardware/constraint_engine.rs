use crate::ugdm::entities::{Project, Scene};

use super::{md_profile, sms_profile, snes_profile, HwStatus};

pub fn hw_status_for_project(
    project_dir: &std::path::Path,
    project: &Project,
    scene: &Scene,
    source_kind: Option<&str>,
) -> Result<HwStatus, String> {
    if crate::compiler::ipes::enabled(project) {
        let sprites = crate::compiler::ipes::objects(scene, &project.target);
        let mut status = if project.target == "megadrive" {
            md_profile::hw_status_with_video(
                &sprites,
                source_kind,
                md_profile::MdVideoProfile::for_project(project),
                Some(project_dir),
            )
        } else {
            hw_status_for_target_with_source_kind(&project.target, &sprites, source_kind)?
        };
        if let Err(message) = crate::compiler::ipes::geometry(scene) {
            status.errors.push(message);
        }
        if project.target == "sms" {
            // Allocation in the level emitter. Include both pose buffers and
            // reserve the name table / SAT (2 KiB outside the pattern area).
            status.tilemap_resident_bytes = (304 + 43) * 32;
            status.hud_resident_bytes = 21 * 32;
            status.sprite_resident_bytes = 80 * 32;
            status.resident_vram_bytes = 448 * 32;
            status.vram_used = status.resident_vram_bytes + 2048;
            status.warnings.push("Vale dos Ipês · 304 padrões de cenário. O modo 4 aproxima detalhes e reserva 64 padrões dinâmicos e 80 para atores. A balsa recolhe as pontas ao cruzar o Saci.".into());
        }
        return Ok(status);
    }
    if project.target == "megadrive" {
        return Ok(md_profile::hw_status_with_video(
            scene,
            source_kind,
            md_profile::MdVideoProfile::for_project(project),
            Some(project_dir),
        ));
    }
    hw_status_for_target_with_source_kind(&project.target, scene, source_kind)
}

#[cfg(test)]
pub fn hw_status_for_target(target: &str, scene: &Scene) -> Result<HwStatus, String> {
    hw_status_for_target_with_source_kind(target, scene, None)
}

pub fn hw_status_for_target_with_source_kind(
    target: &str,
    scene: &Scene,
    source_kind: Option<&str>,
) -> Result<HwStatus, String> {
    match target {
        "megadrive" => Ok(md_profile::hw_status_with_source_kind(scene, source_kind)),
        "snes" => Ok(snes_profile::hw_status_with_source_kind(scene, source_kind)),
        "sms" => Ok(sms_profile::hw_status_with_source_kind(scene, source_kind)),
        other => Err(format!(
            "Target '{}' nao suportado. Use 'megadrive', 'snes' ou 'sms'.",
            other
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ugdm::entities::Scene;

    fn empty_scene() -> Scene {
        Scene {
            scene_id: "main".to_string(),
            schema_version: Some(crate::ugdm::entities::CURRENT_SCHEMA_VERSION.to_string()),
            display_name: Some("Main Scene".to_string()),
            background_layers: Vec::new(),
            entities: Vec::new(),
            palettes: Vec::new(),
            retrofx: None,
            collision_map: None,
            layers: None,
        }
    }

    #[test]
    fn rejects_unknown_target() {
        let error =
            hw_status_for_target("unknown", &empty_scene()).expect_err("target should fail");
        assert!(error.contains("nao suportado"));
    }

    #[test]
    fn returns_status_for_megadrive_scene() {
        let status = hw_status_for_target("megadrive", &empty_scene()).expect("megadrive status");
        assert_eq!(status.vram_limit, 65_536);
        assert_eq!(status.bg_layers_limit, 3);
    }
}
