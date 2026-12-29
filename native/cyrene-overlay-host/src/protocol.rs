use serde::{Deserialize, Serialize};

/// Control messages sent by the Electron main process over the Unix socket.
///
/// The wire format is one JSON object per line. `Frame` messages are special:
/// their JSON header line is immediately followed by exactly `stride * height`
/// bytes of BGRA pixel data.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Control {
    Init {
        protocol: u32,
        #[serde(default)]
        scale: Option<i32>,
        width: u32,
        height: u32,
        x: i32,
        y: i32,
        #[serde(default)]
        output: Option<String>,
        #[serde(default)]
        dmabuf: bool,
    },
    Size {
        width: u32,
        height: u32,
    },
    Move {
        x: i32,
        y: i32,
        #[serde(default)]
        output: Option<String>,
    },
    Show,
    Hide,
    Interactive {
        interactive: bool,
    },
    Layer {
        layer: String,
    },
    Cursor {
        cursor: String,
    },
    Quit,
}

#[derive(Debug, Clone, Deserialize)]
pub struct FrameHeader {
    pub seq: u64,
    pub width: u32,
    pub height: u32,
    pub stride: u32,
}

impl FrameHeader {
    pub fn byte_len(&self) -> Option<usize> {
        if self.width == 0 || self.height == 0 || self.width > 16384 || self.height > 16384 {
            return None;
        }
        let stride = self.stride as usize;
        let height = self.height as usize;
        if stride < self.width as usize * 4 {
            return None;
        }
        stride.checked_mul(height)
    }
}

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Rectangle {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct DmabufPlane {
    pub offset: u32,
    pub stride: u32,
    pub size: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DmabufFrameHeader {
    pub r#type: String,
    pub seq: u64,
    pub width: u32,
    pub height: u32,
    pub pixel_format: String,
    pub modifier: String,
    pub planes: Vec<DmabufPlane>,
    pub timestamp_us: u64,
    pub dirty_rect: Rectangle,
    pub capture_update_rect: Option<Rectangle>,
}

impl DmabufFrameHeader {
    pub fn validate(&self) -> Result<(), String> {
        if self.r#type != "frame_dmabuf"
            || self.width == 0
            || self.height == 0
            || self.width > 16384
            || self.height > 16384
            || self.pixel_format != "argb8888"
            || self.planes.len() != 1
        {
            return Err("invalid DMA-BUF frame header".into());
        }
        let plane = self.planes[0];
        let required = (plane.offset as u64)
            .checked_add(plane.stride as u64 * self.height as u64)
            .ok_or("invalid DMA-BUF plane size")?;
        if plane.stride < self.width.saturating_mul(4)
            || (plane.size as u64) < required
            || plane.size as u64 > 128 * 1024 * 1024
            || parse_modifier(&self.modifier).is_none()
        {
            return Err("invalid DMA-BUF plane metadata".into());
        }
        valid_rect(self.dirty_rect, self.width, self.height)?;
        if let Some(rect) = self.capture_update_rect {
            valid_rect(rect, self.width, self.height)?;
        }
        Ok(())
    }
}

pub fn parse_modifier(value: &str) -> Option<u64> {
    if let Some(hex) = value
        .strip_prefix("0x")
        .or_else(|| value.strip_prefix("0X"))
    {
        u64::from_str_radix(hex, 16).ok()
    } else {
        value.parse().ok()
    }
}

fn valid_rect(rect: Rectangle, width: u32, height: u32) -> Result<(), String> {
    if rect.x < 0 || rect.y < 0 || rect.width < 0 || rect.height < 0 {
        return Err("negative DMA-BUF rectangle".into());
    }
    if rect.x as u32 > width
        || rect.y as u32 > height
        || rect.x.saturating_add(rect.width) as u32 > width
        || rect.y.saturating_add(rect.height) as u32 > height
    {
        return Err("DMA-BUF rectangle outside frame".into());
    }
    Ok(())
}

/// Messages sent by the host back to Electron.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum HostEvent {
    FrameAck {
        seq: u64,
        mode: FrameMode,
        accepted: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        reason: Option<String>,
    },
    Ready {
        protocol: u32,
        version: String,
        width: u32,
        height: u32,
        output: Option<String>,
        scale: i32,
        dmabuf: bool,
    },
    Pointer {
        event: PointerEventName,
        x: f64,
        y: f64,
        #[serde(skip_serializing_if = "Option::is_none")]
        button: Option<u32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        time: Option<u32>,
        #[serde(skip_serializing_if = "Option::is_none")]
        delta_x: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        delta_y: Option<f64>,
    },
    Drag {
        phase: DragPhase,
        x: i32,
        y: i32,
    },
    Position {
        x: i32,
        y: i32,
        output: Option<String>,
        output_x: i32,
        output_y: i32,
        scale: i32,
    },
    Error {
        code: String,
        message: String,
    },
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FrameMode {
    Shm,
    Dmabuf,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum PointerEventName {
    Enter,
    Leave,
    Motion,
    Down,
    Up,
    Cancel,
    Axis,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DragPhase {
    Start,
    Move,
    End,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_init() {
        let c: Control = serde_json::from_str(
            r#"{"type":"init","protocol":1,"width":400,"height":500,"x":12,"y":34,"output":"HDMI-A-1"}"#,
        )
        .unwrap();
        match c {
            Control::Init {
                protocol,
                width,
                height,
                x,
                y,
                output,
                ..
            } => {
                assert_eq!((protocol, width, height, x, y), (1, 400, 500, 12, 34));
                assert_eq!(output.as_deref(), Some("HDMI-A-1"));
            }
            _ => panic!("wrong variant"),
        }
    }

    #[test]
    fn parses_move_with_optional_output_target() {
        let movement: Control = serde_json::from_str(
            r#"{"type":"move","x":12,"y":34,"output":"DP-2"}"#,
        )
        .unwrap();
        match movement {
            Control::Move { x, y, output } => {
                assert_eq!((x, y), (12, 34));
                assert_eq!(output.as_deref(), Some("DP-2"));
            }
            _ => panic!("wrong variant"),
        }
        let legacy: Control =
            serde_json::from_str(r#"{"type":"move","x":1,"y":2}"#).unwrap();
        match legacy {
            Control::Move { output, .. } => assert_eq!(output, None),
            _ => panic!("wrong variant"),
        }
    }

    #[test]
    fn parses_frame_header_and_checks_stride() {
        let h: FrameHeader =
            serde_json::from_str(r#"{"type":"frame","seq":0,"width":10,"height":5,"stride":48}"#)
                .unwrap();
        assert_eq!(h.byte_len(), Some(240));
        let bad: FrameHeader =
            serde_json::from_str(r#"{"type":"frame","seq":1,"width":10,"height":5,"stride":8}"#)
                .unwrap();
        assert_eq!(bad.byte_len(), None);
    }

    #[test]
    fn rejects_missing_protocol_and_frame_sequence() {
        assert!(
            serde_json::from_str::<Control>(
                r#"{"type":"init","width":400,"height":500,"x":12,"y":34}"#,
            )
            .is_err()
        );
        assert!(
            serde_json::from_str::<FrameHeader>(
                r#"{"type":"frame","width":10,"height":5,"stride":40}"#,
            )
            .is_err()
        );
    }

    #[test]
    fn validates_dmabuf_frame_metadata_before_import() {
        let valid: DmabufFrameHeader = serde_json::from_str(
            r#"{"type":"frame_dmabuf","seq":7,"width":400,"height":500,"pixelFormat":"argb8888","modifier":"0","planes":[{"offset":0,"stride":1600,"size":800000}],"timestampUs":123,"dirtyRect":{"x":0,"y":0,"width":400,"height":500}}"#,
        ).unwrap();
        assert!(valid.validate().is_ok());
        assert_eq!(parse_modifier("0"), Some(0));
        assert_eq!(parse_modifier("0xF"), Some(15));
        assert_eq!(parse_modifier("bad"), None);
        let mut invalid = valid.clone();
        invalid.planes[0].size = 799_999;
        assert!(invalid.validate().is_err());
        let mut invalid = valid;
        invalid.dirty_rect.x = 1;
        assert!(invalid.validate().is_err());
    }
}

#[cfg(test)]
mod boundary_tests {
    use super::*;

    #[test]
    fn rejects_frame_headers_with_overflowing_stride() {
        let header = FrameHeader {
            seq: 0,
            width: u32::MAX,
            height: u32::MAX,
            stride: u32::MAX,
        };
        assert!(header.byte_len().is_none());
    }

    #[test]
    fn rejects_zero_or_short_headers() {
        let header = FrameHeader {
            seq: 0,
            width: 4,
            height: 2,
            stride: 0,
        };
        assert!(header.byte_len().is_none());
        assert!(serde_json::from_str::<Control>(r#"{"type":"size","width":0,"height":4}"#).is_ok());
    }
}

#[cfg(test)]
mod fuzz_tests {
    use super::*;

    #[test]
    fn arbitrary_json_never_panics() {
        // Deterministic pseudo-random byte strings; parsing must return Err or
        // a valid message, never panic.
        let mut seed: u64 = 0x9e3779b97f4a7c15;
        for _ in 0..2000 {
            seed = seed
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            let len = (seed as usize % 96) + 1;
            let mut bytes = vec![0u8; len];
            for b in &mut bytes {
                seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
                *b = (seed >> 33) as u8;
            }
            let text = String::from_utf8_lossy(&bytes);
            let _ = serde_json::from_str::<Control>(&text);
            let _ = serde_json::from_str::<FrameHeader>(&text);
        }
    }

    #[test]
    fn frame_headers_bound_dimensions() {
        for (w, h, stride) in [(0u32, 1u32, 0u32), (1, 0, 4), (u32::MAX, 2, u32::MAX)] {
            let header = FrameHeader {
                seq: 0,
                width: w,
                height: h,
                stride,
            };
            let _ = header.byte_len();
        }
    }
}
