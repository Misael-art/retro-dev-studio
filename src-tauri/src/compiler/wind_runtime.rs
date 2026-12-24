//! Action track for the built-in wind demo. Movement, jumps, pickups, terrain
//! and the initial transforms remain authored in the scene and its graphs.
//! All three emitters call the same update once after physics and logic.
use super::ast_generator::{AstNode, AstOutput};
use crate::core::project_mgr::{WIND_HERO, WIND_POSES};

pub(super) const TRACKS: &[(&str, &str)] = &[
    ("spr_saci", "wind_pose"),
    ("spr_peneira", "wind_foe"),
    ("spr_capim", "wind_leaf"),
    ("spr_capim__broto", "wind_tip"),
];

pub(super) const DRIFT: &[&str] = &["spr_nuvem", "spr_nuvem__cirro", "spr_borboleta"];

pub(super) fn pose(var: &str) -> Option<&'static str> {
    TRACKS
        .iter()
        .find(|(name, _)| *name == var)
        .map(|(_, pose)| *pose)
}

pub(super) fn enabled(ast: &AstOutput) -> bool {
    let has = |var: &str, path: &str, count: u32, time: u32| {
        ast.sprite_assets.iter().any(|a| {
            a.asset_path == path
                && a.resource_name == var
                && a.default_animation.as_ref().is_some_and(|clip| {
                    clip.frames.iter().copied().eq(0..count)
                        && clip.looping
                        && clip.frame_time == time
                        && clip.frame_times.is_none()
                })
        })
    };
    has("saci", WIND_HERO, WIND_POSES, 2)
        && has("peneira", "assets/sprites/vale_peneira.png", 6, 4)
        && has("capim", "assets/sprites/vale_capim.png", 6, 5)
        && ast
            .nodes
            .iter()
            .any(|n| matches!(n, AstNode::ApplyPhysics{var_name,..} if var_name=="spr_saci"))
        && TRACKS
            .iter()
            .map(|(name, _)| name)
            .chain(DRIFT)
            .all(|name| {
                ast.nodes
                    .iter()
                    .any(|n| matches!(n, AstNode::SpawnSprite{var_name,..} if var_name==*name))
            })
}

pub(super) const SNAPSHOT: &str = "        wind_old_x = spr_saci_x;\n";
pub(super) fn tick(button: &str) -> String {
    format!("        wind_step(({button}) != 0);\n")
}

// Avoid fixed-point products and division in the Z80 hot path. Coordinates
// come from the compiled scene. Facing follows the graph's signed displacement,
// including a move triggered on an edge rather than on every held sample.
pub(super) const CODE: &str = r#"
#define WIND_REST 0
#define WIND_RISE 1
#define WIND_SPIN 2
#define WIND_TURN 3
#define WIND_FADE 4
#define WIND_HIT  5
static unsigned char wind_mode, wind_age, wind_clock, wind_left, wind_lock;
static unsigned char wind_pose, wind_air, wind_land, wind_hop, wind_speed;
static int wind_old_x;
#ifndef WIND_COURSE
static unsigned char wind_foe, wind_leaf, wind_tip, wind_stun;
static int wind_origin;
static unsigned char wind_escape;
static unsigned int wind_sky;
#endif
static const unsigned char wind_idle[] = {0,1,2,1,0,4,5,4,0,6,7,8,3,2,1,0};
#ifndef WIND_COURSE
static const unsigned char wind_sway[] = {0,1,2,3,4,5,0,1,2,1,0,5,0,0,0,0};
#endif

static void wind_step(unsigned char spin) {
    int dx;
    unsigned char phase;
    dx = spr_saci_x - wind_old_x;
    ++wind_clock;
#ifndef WIND_COURSE
    ++wind_sky;
    if ((wind_clock & 3)==0) spr_nuvem_x += (wind_sky & 512) ? -1 : 1;
    if ((wind_clock & 7)==0) spr_nuvem__cirro_x += (wind_sky & 512) ? 1 : -1;
    if ((wind_clock & 3)==0) spr_borboleta_x += (wind_sky & 64) ? -1 : 1;
    phase = wind_mode == WIND_SPIN ? (wind_clock >> 1) : (wind_clock >> 2);
    wind_leaf = wind_sway[phase & 15];
    wind_tip = wind_sway[(phase + 9) & 15];
    wind_foe = (wind_clock >> 2) & 3;
    if (wind_stun) {
        --wind_stun;
        if (wind_stun > 36) {
            wind_foe = 4 + ((wind_stun >> 1) & 1);
            if (wind_stun >= 52) spr_peneira_x -= 3;
            else spr_peneira_x += 3;
        } else spr_peneira_x = wind_origin;
    }
#endif
    if (!spin) wind_lock = 0;
    if (!spr_saci_on_ground || spr_saci_vel_y < 0) wind_air = 1;
    else if (wind_air) { wind_air = 0; wind_land = 5; }
    if (wind_mode == WIND_REST && spin && !wind_lock) {
        wind_mode = WIND_RISE;
        wind_age = 0;
        wind_speed = 0;
    }
    if (wind_mode == WIND_SPIN && dx && ((dx < 0) != wind_left)) {
        wind_mode = WIND_TURN;
        wind_age = 0;
    }
    if (wind_mode == WIND_REST || wind_mode == WIND_RISE) {
        if (dx) wind_left = (dx < 0);
    }
    if (!spin && (wind_mode == WIND_RISE || wind_mode == WIND_SPIN || wind_mode == WIND_TURN)) {
        if (wind_mode == WIND_RISE && wind_age < 18) wind_age = 24;
        else wind_age = 0;
        wind_mode = WIND_FADE;
    }
    if (wind_mode == WIND_REST) {
        if (wind_air) {
            wind_pose = 102 + (spr_saci_vel_y < -20 ? 0 : (spr_saci_vel_y > 20 ? 2 : 1));
            if (wind_left) wind_pose += 3;
        } else if (wind_land) {
            wind_pose = 9 + (wind_land > 2 ? 0 : 1);
            if (wind_left) wind_pose += 85;
            --wind_land;
        } else if (dx) {
            wind_pose = 9 + (wind_hop >> 1);
            wind_hop = (wind_hop + 1) & 15;
            if (wind_left) wind_pose += 85;
        } else {
            wind_hop = 0;
            wind_pose = wind_idle[(wind_clock >> 2) & 15];
            if (wind_left) wind_pose += 85;
#ifndef WIND_COURSE
            if (wind_stun && wind_escape) wind_pose = 111;
            else if (spr_saci_x + 44 > spr_peneira_x && (wind_clock & 31)<9) wind_pose = 108;
#endif
        }
    } else if (wind_mode == WIND_RISE) {
        phase = wind_age >> 1;
        wind_pose = 17 + phase;
        if (wind_left && phase >= 15) wind_pose = 73 + phase - 15;
        if (wind_age < 8) spr_saci_x = wind_old_x;
        if (++wind_age == 42) { wind_mode = WIND_SPIN; wind_age = 0; }
    } else if (wind_mode == WIND_SPIN) {
        if (dx && wind_speed < 12) ++wind_speed;
        if (!dx && wind_speed) --wind_speed;
        if (wind_speed > 2) {
            if (wind_left) --spr_saci_x; else ++spr_saci_x;
            if (wind_speed > 8) { if (wind_left) --spr_saci_x; else ++spr_saci_x; }
        }
        wind_pose = (wind_left ? 46 : 38) + ((wind_age++ >> 1) & 7);
    } else if (wind_mode == WIND_TURN) {
        spr_saci_x = wind_old_x;
        if (wind_age < 3) spr_saci_x += wind_left ? -1 : 1;
        wind_pose = 54 + (wind_age >> 1);
        if (++wind_age == 6) {
            wind_left = !wind_left; wind_mode = WIND_SPIN; wind_age = 0; wind_speed = 0;
        }
    } else if (wind_mode == WIND_FADE) {
        phase = wind_age >> 1;
        wind_pose = 57 + phase;
        if (wind_left && phase < 6) wind_pose = 79 + phase;
        if (++wind_age == 32) { wind_mode = WIND_REST; wind_land = 3; }
    } else {
        spr_saci_x = wind_old_x;
        if (wind_age < 12) spr_saci_x -= 2;
        if (wind_age > 10 && spr_saci_vel_y < 0) spr_saci_vel_y = 0;
        wind_pose = wind_age < 5 ? 108 : (wind_age < 14 ? 109 : (wind_age < 26 ? 110 : 18));
        if (++wind_age == 34) { wind_mode = WIND_REST; wind_land = 0; }
    }
    if (spr_saci_x < 0) spr_saci_x = 0;
    if (spr_saci_x > 224) spr_saci_x = 224;
#ifndef WIND_COURSE
    if (!wind_stun && spr_saci_x + 20 > spr_peneira_x && spr_saci_x + 8 < spr_peneira_x + 16
        && spr_saci_y + 34 > spr_peneira_y && spr_saci_y + 8 < spr_peneira_y + 16) {
        wind_origin = spr_peneira_x;
        wind_foe = 4;
        wind_stun = 68;
        wind_lock = 1;
        wind_escape = (wind_mode == WIND_SPIN || wind_mode == WIND_TURN);
        if (wind_escape) {
            wind_mode = WIND_FADE; wind_age = 0;
        } else {
            wind_mode = WIND_HIT; wind_age = 0; wind_pose = 108;
            spr_saci_vel_y = -56; spr_saci_on_ground = 0;
        }
    }
#endif
}
"#;

// Sixteen cells per page keep the byte offset below 0x3000; one 768-byte
// transfer replaces the resident OBJ pose after the OAM shadow is uploaded.
pub(super) const SNES_PAGE: u32 = 16;
pub(super) fn snes_pages(
    asset: &super::ast_generator::SpriteAsset,
) -> impl Iterator<Item = String> + '_ {
    let count = if asset.asset_path == WIND_HERO {
        WIND_POSES / SNES_PAGE
    } else {
        1
    };
    (0..count).map(|i| {
        if i == 0 {
            asset.resource_name.clone()
        } else {
            format!("{}_page{i}", asset.resource_name)
        }
    })
}
