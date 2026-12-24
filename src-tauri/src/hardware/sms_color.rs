//! Cor de 6 bits do Master System, no mesmo arranjo `--BBGGRR` lido do
//! savestate do Genesis Plus GX em `emulator/vdp_snapshot.rs`.
//!
//! A ida e a volta usam os quatro níveis 0, 85, 170 e 255. O decodificador
//! do snapshot faz `(canal) * 85`; aqui o canal de 8 bits escolhe o nível
//! mais próximo.

/// Quantiza um canal de 8 bits para os 2 bits do VDP.
pub fn quantize_channel(channel: u8) -> u8 {
    // Meios entre 0, 85, 170 e 255.
    if channel < 43 {
        0
    } else if channel < 128 {
        1
    } else if channel < 213 {
        2
    } else {
        3
    }
}

/// Empacota RGB888 no byte de CRAM (`--BBGGRR`, bits 0–5).
pub fn rgb888_to_sms(red: u8, green: u8, blue: u8) -> u8 {
    quantize_channel(red) | (quantize_channel(green) << 2) | (quantize_channel(blue) << 4)
}

/// Desfaz o byte de CRAM para o RGB que o snapshot reconstrói.
pub fn sms_to_rgb888(color: u8) -> (u8, u8, u8) {
    (
        (color & 3) * 85,
        ((color >> 2) & 3) * 85,
        ((color >> 4) & 3) * 85,
    )
}

/// Lê `#RRGGBB`. Cor inválida vira preto, e o chamador decide se isso é erro.
pub fn parse_hex_color(text: &str) -> Option<(u8, u8, u8)> {
    let hex = text.trim().trim_start_matches('#');
    if hex.len() != 6 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let value = u32::from_str_radix(hex, 16).ok()?;
    Some((
        ((value >> 16) & 0xFF) as u8,
        ((value >> 8) & 0xFF) as u8,
        (value & 0xFF) as u8,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rgb222_roundtrip_matches_the_savestate_decoder() {
        let packed = rgb888_to_sms(255, 170, 85);
        assert_eq!(sms_to_rgb888(packed), (255, 170, 85));
        assert_eq!(packed & 0xC0, 0, "só os 6 bits de cor");
        assert_eq!(rgb888_to_sms(0, 0, 0), 0);
        assert_eq!(rgb888_to_sms(255, 255, 255), 0x3F);
    }
}
