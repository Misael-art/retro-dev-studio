use crate::emulator::libretro_ffi::{FrameSize, PixelFormat};

#[derive(Debug, serde::Serialize, Clone)]
pub struct FramePayload {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub core_epoch: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rom_sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frame_sequence: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frame_index: Option<u64>,
}

impl FramePayload {
    /// Continuous desktop playback. Keep the event metadata and send the
    /// pixels as bytes instead of hundreds of thousands of JSON numbers.
    /// Layout: little-endian header length, UTF-8 JSON header, RGBA.
    pub fn into_packet(mut self) -> Result<Vec<u8>, String> {
        let pixels = std::mem::take(&mut self.rgba);
        let mut bytes = Vec::with_capacity(pixels.len() + 256);
        bytes.extend_from_slice(&[0; 4]);
        serde_json::to_writer(&mut bytes, &self).map_err(|e| e.to_string())?;
        let header_len = u32::try_from(bytes.len() - 4).map_err(|e| e.to_string())?;
        bytes[..4].copy_from_slice(&header_len.to_le_bytes());
        bytes.extend_from_slice(&pixels);
        Ok(bytes)
    }
}

pub fn framebuffer_to_rgba(src: &[u8], size: FrameSize, pixel_format: PixelFormat) -> FramePayload {
    let pixel_count = (size.width * size.height) as usize;
    let mut rgba = vec![0u8; pixel_count * 4];

    match pixel_format {
        PixelFormat::Xrgb8888 => {
            for index in 0..pixel_count {
                let src_offset = index * 4;
                let pixel = u32::from_le_bytes([
                    src[src_offset],
                    src[src_offset + 1],
                    src[src_offset + 2],
                    src[src_offset + 3],
                ]);
                write_rgba(
                    &mut rgba,
                    index,
                    expand_8((pixel >> 16) as u8),
                    expand_8((pixel >> 8) as u8),
                    expand_8(pixel as u8),
                );
            }
        }
        PixelFormat::Rgb565 => {
            for index in 0..pixel_count {
                let src_offset = index * 2;
                let pixel = u16::from_le_bytes([src[src_offset], src[src_offset + 1]]);
                let red = ((pixel >> 11) & 0x1F) as u8;
                let green = ((pixel >> 5) & 0x3F) as u8;
                let blue = (pixel & 0x1F) as u8;
                write_rgba(
                    &mut rgba,
                    index,
                    expand_5(red),
                    expand_6(green),
                    expand_5(blue),
                );
            }
        }
        PixelFormat::Xrgb1555 => {
            for index in 0..pixel_count {
                let src_offset = index * 2;
                let pixel = u16::from_le_bytes([src[src_offset], src[src_offset + 1]]);
                let red = ((pixel >> 10) & 0x1F) as u8;
                let green = ((pixel >> 5) & 0x1F) as u8;
                let blue = (pixel & 0x1F) as u8;
                write_rgba(
                    &mut rgba,
                    index,
                    expand_5(red),
                    expand_5(green),
                    expand_5(blue),
                );
            }
        }
    }

    FramePayload {
        width: size.width,
        height: size.height,
        rgba,
        core_epoch: None,
        rom_sha256: None,
        frame_sequence: None,
        frame_index: None,
    }
}

fn write_rgba(dst: &mut [u8], index: usize, red: u8, green: u8, blue: u8) {
    let dst_offset = index * 4;
    dst[dst_offset] = red;
    dst[dst_offset + 1] = green;
    dst[dst_offset + 2] = blue;
    dst[dst_offset + 3] = 0xFF;
}

fn expand_8(value: u8) -> u8 {
    value
}

fn expand_6(value: u8) -> u8 {
    (value << 2) | (value >> 4)
}

fn expand_5(value: u8) -> u8 {
    (value << 3) | (value >> 2)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_xrgb8888_to_rgba() {
        let src = 0x00123456u32.to_le_bytes();
        let payload = framebuffer_to_rgba(
            &src,
            FrameSize {
                width: 1,
                height: 1,
                pitch: 4,
            },
            PixelFormat::Xrgb8888,
        );

        assert_eq!(payload.rgba, vec![0x12, 0x34, 0x56, 0xFF]);
    }

    #[test]
    fn converts_rgb565_to_rgba() {
        // O agrupamento 5-6-5 descreve os campos R/G/B do formato RGB565 e é a
        // leitura correta aqui; reagrupar como o clippy sugere destruiria essa
        // semântica.
        #[allow(clippy::unusual_byte_groupings)]
        let src = 0b11111_111111_00000u16.to_le_bytes();
        let payload = framebuffer_to_rgba(
            &src,
            FrameSize {
                width: 1,
                height: 1,
                pitch: 2,
            },
            PixelFormat::Rgb565,
        );

        assert_eq!(payload.rgba[0], 0xFF);
        assert_eq!(payload.rgba[1], 0xFF);
        assert_eq!(payload.rgba[2], 0x00);
        assert_eq!(payload.rgba[3], 0xFF);
    }
}
