use base64::{engine::general_purpose::STANDARD, Engine};
use cu_core::journal::digest;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Cursor;

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Region {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

impl Region {
    pub fn valid(&self, width: u32, height: u32) -> bool {
        self.width > 0
            && self.height > 0
            && u64::from(self.width) * u64::from(self.height) <= 320_000
            && self
                .x
                .checked_add(self.width)
                .is_some_and(|end| end <= width)
            && self
                .y
                .checked_add(self.height)
                .is_some_and(|end| end <= height)
    }
}

pub struct ClickFrame {
    region: Region,
    geometry: (u64, u64, f64),
    fingerprint: String,
    approved: Value,
    target: Option<Region>,
    pub timeout_ms: u64,
}

#[cfg(target_os = "linux")]
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
pub struct StagePlacement {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

#[cfg(target_os = "linux")]
impl StagePlacement {
    fn fits(self, width: u32, height: u32) -> bool {
        self.width != 0
            && self.height != 0
            && self
                .x
                .checked_add(self.width)
                .is_some_and(|end| end <= width)
            && self
                .y
                .checked_add(self.height)
                .is_some_and(|end| end <= height)
    }

    pub fn matches_capture(self, state: &Value) -> bool {
        capture_geometry(state) == Ok((u64::from(self.width), u64::from(self.height), 1.0))
            && state["image"]["mimeType"] == "image/png"
            && capture_identity(state).is_ok()
    }
}

#[cfg(target_os = "linux")]
pub fn nested_click_point(
    child: &Value,
    stage: &Value,
    placement: StagePlacement,
    outer: StagePlacement,
    (x, y): (u32, u32),
) -> Result<(u32, u32), &'static str> {
    if !outer.fits(1366, 850)
        || !placement.fits(outer.width, outer.height)
        || x >= placement.width
        || y >= placement.height
        || !placement.matches_capture(child)
        || !outer.matches_capture(stage)
    {
        return Err("nested_target_changed");
    }
    let left = x.saturating_sub(24);
    let top = y.saturating_sub(24);
    let region = Region {
        x: left,
        y: top,
        width: (x + 25).min(placement.width) - left,
        height: (y + 25).min(placement.height) - top,
    };
    let outer_region = Region {
        x: placement.x + left,
        y: placement.y + top,
        ..region
    };
    if window_image(child, Some(&region))? != window_image(stage, Some(&outer_region))? {
        return Err("nested_frame_changed");
    }
    Ok((placement.x + x, placement.y + y))
}

#[cfg(any(target_os = "macos", windows, test))]
pub struct DragPoints {
    pub from: (u32, u32),
    pub to: (u32, u32),
    pub duration_ms: u32,
}

#[cfg(windows)]
#[derive(Debug, PartialEq)]
pub struct ScrollInput {
    pub point: (u32, u32),
    pub direction: &'static str,
    pub amount: u32,
}

impl ClickFrame {
    pub fn new(state: &Value, region: Region) -> Result<(Self, Value), &'static str> {
        capture_identity(state)?;
        let geometry = capture_geometry(state)?;
        let image = window_image(state, Some(&region))?;
        let fingerprint = image_hash(&image)?;
        Ok((
            Self {
                region,
                geometry,
                fingerprint,
                approved: image.clone(),
                target: None,
                timeout_ms: 2200,
            },
            image,
        ))
    }

    /// Compare the approved pixels around a point. Unrelated animation
    /// outside this area cannot authorize a click or prove a change.
    pub fn focus_point(&mut self, x: u32, y: u32) -> Result<(), &'static str> {
        self.coordinates(x, y).ok_or("outside_region")?;
        let left = x.saturating_sub(24);
        let top = y.saturating_sub(24);
        self.target = Some(Region {
            x: left,
            y: top,
            width: (x + 25).min(self.region.width) - left,
            height: (y + 25).min(self.region.height) - top,
        });
        self.fingerprint = self.fingerprint_for(&self.approved)?;
        Ok(())
    }

    fn fingerprint_for(&self, image: &Value) -> Result<String, &'static str> {
        match self.target.as_ref() {
            None => image_hash(image),
            Some(target) => image_hash(&window_image(&json!({"image":image}), Some(target))?),
        }
    }

    pub fn coordinates(&self, x: u32, y: u32) -> Option<(u32, u32)> {
        if x >= self.region.width || y >= self.region.height {
            return None;
        }
        Some((self.region.x + x, self.region.y + y))
    }

    #[cfg(windows)]
    pub fn scroll_input(&self, step: &Value) -> Result<ScrollInput, &'static str> {
        if !step.as_object().is_some_and(|fields| {
            fields.keys().all(|key| {
                matches!(
                    key.as_str(),
                    "op" | "frame" | "x" | "y" | "value" | "amount"
                )
            })
        }) {
            return Err("invalid_scroll");
        }
        let point = (|| {
            self.coordinates(
                u32::try_from(step["x"].as_u64()?).ok()?,
                u32::try_from(step["y"].as_u64()?).ok()?,
            )
        })()
        .ok_or("outside_region")?;
        let direction = match step["value"].as_str() {
            Some("up") => "up",
            Some("down") => "down",
            Some("left") => "left",
            Some("right") => "right",
            _ => return Err("invalid_scroll"),
        };
        let amount = step
            .get("amount")
            .map_or(Some(3), Value::as_u64)
            .filter(|amount| (1..=50).contains(amount))
            .ok_or("invalid_scroll")? as u32;
        Ok(ScrollInput {
            point,
            direction,
            amount,
        })
    }

    #[cfg(any(target_os = "macos", windows, test))]
    pub fn drag_points(&self, step: &Value) -> Result<DragPoints, &'static str> {
        let point = |x: &str, y: &str| {
            self.coordinates(
                u32::try_from(step[x].as_u64()?).ok()?,
                u32::try_from(step[y].as_u64()?).ok()?,
            )
        };
        let from = point("x", "y").ok_or("outside_region")?;
        let to = point("toX", "toY").ok_or("outside_region")?;
        let duration = step
            .get("durationMs")
            .map_or(Some(350), Value::as_u64)
            .filter(|duration| (100..=2000).contains(duration))
            .ok_or("invalid_drag")?;
        if from == to {
            return Err("invalid_drag");
        }
        Ok(DragPoints {
            from,
            to,
            duration_ms: duration as u32,
        })
    }

    pub fn confirm<'a>(&self, state: &'a Value) -> Result<&'a str, &'static str> {
        if self.fingerprint_for(&self.crop(state)?)? != self.fingerprint {
            return Err("frame_changed");
        }
        capture_identity(state)
    }

    pub fn change(&self, state: &Value) -> Result<Option<(String, Value)>, &'static str> {
        let image = self.crop(state)?;
        let fingerprint = self.fingerprint_for(&image)?;
        Ok((fingerprint != self.fingerprint).then_some((fingerprint, image)))
    }

    fn crop(&self, state: &Value) -> Result<Value, &'static str> {
        capture_identity(state)?;
        if capture_geometry(state)? != self.geometry {
            return Err("frame_changed");
        }
        window_image(state, Some(&self.region))
    }
}

fn capture_identity(state: &Value) -> Result<&str, &'static str> {
    if state["screenshot_frame_valid"] != true
        || !matches!(
            state.get("screenshot_error"),
            None | Some(Value::Null | Value::Bool(false))
        )
    {
        return Err("capture_unavailable");
    }
    state["capture_id"]
        .as_str()
        .filter(|id| !id.is_empty())
        .ok_or("capture_unavailable")
}

fn capture_geometry(state: &Value) -> Result<(u64, u64, f64), &'static str> {
    let width = state["screenshot_width"]
        .as_u64()
        .filter(|width| *width > 0)
        .ok_or("capture_unavailable")?;
    let height = state["screenshot_height"]
        .as_u64()
        .filter(|height| *height > 0)
        .ok_or("capture_unavailable")?;
    let scale = match state.get("screenshot_scale") {
        Some(scale) => scale.as_f64().filter(|scale| *scale > 0.0),
        #[cfg(windows)]
        None => native_windows_scale(state, width, height),
        #[cfg(not(windows))]
        None => None,
    };
    Ok((width, height, scale.ok_or("capture_unavailable")?))
}

#[cfg(any(windows, test))]
fn native_windows_scale(state: &Value, width: u64, height: u64) -> Option<f64> {
    // Cua omits scale metadata for native-size Windows screenshots. Require
    // the window coordinate space and native capture bounds to agree.
    (state["coordinate_frame"] == "window"
        && state.get("frame_scale").is_none()
        && state.get("screenshot_original_width").is_none()
        && state["window_bounds"]["width"].as_u64() == Some(width)
        && state["window_bounds"]["height"].as_u64() == Some(height))
    .then_some(1.0)
}

fn image_hash(image: &Value) -> Result<String, &'static str> {
    image["data"]
        .as_str()
        .map(|data| digest(data.as_bytes()))
        .ok_or("capture_unavailable")
}

pub fn window_image(result: &Value, region: Option<&Region>) -> Result<Value, &'static str> {
    let image = &result["image"];
    let data = image["data"]
        .as_str()
        .filter(|data| !data.is_empty())
        .ok_or("capture_unavailable")?;
    let format = match image["mimeType"].as_str() {
        Some(format @ ("image/png" | "image/jpeg")) => format,
        _ => return Err("invalid_image"),
    };
    if result["screenshot_blank"] == true
        || result["screenshot_frame_valid"] == false
        || image["blank"] == true
    {
        return Err("capture_unavailable");
    }
    let Some(region) = region else {
        return Ok(json!({"data":data,"mimeType":format}));
    };
    if format != "image/png" {
        return Err("invalid_image");
    }

    let raw = STANDARD.decode(data).map_err(|_| "invalid_image")?;
    let mut decoder = png::Decoder::new(Cursor::new(raw));
    decoder.set_limits(png::Limits {
        bytes: 160 * 1024 * 1024,
    });
    let mut reader = decoder.read_info().map_err(|_| "invalid_image")?;
    let meta = reader.info();
    if !region.valid(meta.width, meta.height) {
        return Err("invalid_region");
    }
    if meta.bit_depth != png::BitDepth::Eight
        || meta.interlaced
        || meta.color_type == png::ColorType::Indexed
        || meta.animation_control.is_some()
        || meta.width > 32768
        || meta.height > 32768
        || u64::from(meta.width) * u64::from(meta.height) > 33_554_432
        || result["screenshot_width"]
            .as_u64()
            .is_some_and(|width| width != u64::from(meta.width))
        || result["screenshot_height"]
            .as_u64()
            .is_some_and(|height| height != u64::from(meta.height))
    {
        return Err("invalid_image");
    }
    let transparency = meta.trns.as_deref().map(<[u8]>::to_vec);
    let color = meta.color_type;
    let mut source = vec![0; reader.output_buffer_size()];
    let frame = reader
        .next_frame(&mut source)
        .map_err(|_| "invalid_image")?;
    let pixel_size = color.samples();
    let stride = frame.line_size;
    let row_bytes = region.width as usize * pixel_size;
    let mut cropped = Vec::with_capacity(row_bytes * region.height as usize);
    for y in region.y..region.y + region.height {
        let start = y as usize * stride + region.x as usize * pixel_size;
        cropped.extend_from_slice(&source[start..start + row_bytes]);
    }
    let mut output = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut output, region.width, region.height);
        encoder.set_color(color);
        encoder.set_depth(png::BitDepth::Eight);
        if let Some(transparency) = transparency {
            encoder.set_trns(transparency);
        }
        let mut writer = encoder.write_header().map_err(|_| "invalid_image")?;
        writer
            .write_image_data(&cropped)
            .map_err(|_| "invalid_image")?;
        writer.finish().map_err(|_| "invalid_image")?;
    }
    Ok(json!({"data":STANDARD.encode(output),"mimeType":"image/png"}))
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub fn validate_window_png(result: &Value) -> Result<(), &'static str> {
    window_image(
        result,
        Some(&Region {
            x: 0,
            y: 0,
            width: 1,
            height: 1,
        }),
    )
    .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_native_capture_uses_its_verified_bitmap_dimensions() {
        let mut frame = json!({
            "coordinate_frame":"window",
            "window_bounds":{"x":32,"y":86,"width":560,"height":320}
        });
        assert_eq!(native_windows_scale(&frame, 560, 320), Some(1.0));
        assert_eq!(native_windows_scale(&frame, 559, 320), None);
        frame["frame_scale"] = json!(0.5);
        assert_eq!(native_windows_scale(&frame, 560, 320), None);
        frame.as_object_mut().unwrap().remove("frame_scale");
        frame["coordinate_frame"] = json!("desktop");
        assert_eq!(native_windows_scale(&frame, 560, 320), None);
    }

    fn sample(width: u32, height: u32, pixels: &[u8], id: &str) -> Value {
        let mut data = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut data, width, height);
            encoder.set_color(png::ColorType::Rgb);
            let mut writer = encoder.write_header().unwrap();
            writer.write_image_data(pixels).unwrap();
            writer.finish().unwrap();
        }
        json!({"image":{"mimeType":"image/png","data":STANDARD.encode(data)},
            "capture_id":id,"screenshot_frame_valid":true,
            "screenshot_width":width,"screenshot_height":height,"screenshot_scale":1})
    }

    fn captured(color: u8, id: &str) -> Value {
        sample(2, 2, &[color; 12], id)
    }

    #[cfg(windows)]
    #[test]
    fn scroll_uses_window_pixels_and_the_original_amount_contract() {
        let region = Region {
            x: 1,
            y: 0,
            width: 1,
            height: 2,
        };
        let (frame, _) = ClickFrame::new(&captured(17, "before"), region).unwrap();
        assert_eq!(
            frame
                .scroll_input(&json!({"x":0,"y":1,"value":"down"}))
                .unwrap(),
            ScrollInput {
                point: (1, 1),
                direction: "down",
                amount: 3
            }
        );
        assert_eq!(
            frame.scroll_input(&json!({"x":1,"y":1,"value":"down"})),
            Err("outside_region")
        );
        for step in [
            json!({"x":0,"y":1,"value":"diagonal"}),
            json!({"x":0,"y":1,"value":"left","amount":51}),
            json!({"x":0,"y":1,"value":"up","amount":0}),
        ] {
            assert_eq!(frame.scroll_input(&step), Err("invalid_scroll"));
        }
    }

    #[test]
    fn click_requires_the_approved_crop_and_uses_the_fresh_capture_identity() {
        let region = Region {
            x: 1,
            y: 0,
            width: 1,
            height: 2,
        };
        let (frame, _) = ClickFrame::new(&captured(17, "before"), region).unwrap();
        assert_eq!(frame.coordinates(0, 1), Some((1, 1)));
        assert_eq!(frame.coordinates(1, 1), None);
        assert_eq!(frame.confirm(&captured(17, "fresh")).unwrap(), "fresh");
        assert_eq!(
            frame.confirm(&captured(19, "changed")).err(),
            Some("frame_changed")
        );
    }

    #[test]
    fn animation_outside_the_click_target_does_not_mask_a_moved_button() {
        let pixels = vec![17u8; 96 * 48 * 3];
        let (mut frame, _) = ClickFrame::new(
            &sample(96, 48, &pixels, "initial"),
            Region {
                x: 0,
                y: 0,
                width: 96,
                height: 48,
            },
        )
        .unwrap();
        frame.focus_point(16, 20).unwrap();
        let mut animated = pixels.clone();
        animated[95 * 3] = 61;
        assert_eq!(
            frame.confirm(&sample(96, 48, &animated, "fresh")).unwrap(),
            "fresh"
        );
        assert!(frame
            .change(&sample(96, 48, &animated, "fresh"))
            .unwrap()
            .is_none());
        animated[(96 * 20 + 16) * 3] = 32;
        assert_eq!(
            frame.confirm(&sample(96, 48, &animated, "shift")).err(),
            Some("frame_changed")
        );
        assert!(frame
            .change(&sample(96, 48, &animated, "after"))
            .unwrap()
            .is_some());
    }

    #[test]
    fn retina_drag_uses_window_pixels_for_both_endpoints() {
        let region = Region {
            x: 1,
            y: 0,
            width: 1,
            height: 2,
        };
        let mut retina = captured(17, "approved");
        retina["screenshot_scale"] = json!(2);
        let frame = ClickFrame::new(&retina, region).unwrap().0;
        let points = frame
            .drag_points(&json!({"x":0,"y":0,"toX":0,"toY":1,"durationMs":400}))
            .unwrap();
        assert_eq!(
            (points.from, points.to, points.duration_ms),
            ((1, 0), (1, 1), 400)
        );
        assert!(frame
            .drag_points(&json!({"x":0,"y":0,"toX":1,"toY":0}))
            .is_err());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn nested_click_requires_the_same_pixels_at_the_translated_stage_position() {
        let inner = captured(17, "window");
        let mut pixels = [0; 5 * 4 * 3];
        pixels[21..27].fill(17);
        pixels[36..42].fill(17);
        let outer = sample(5, 4, &pixels, "stage");
        let placed = StagePlacement {
            x: 2,
            y: 1,
            width: 2,
            height: 2,
        };
        let stage = StagePlacement {
            x: 100,
            y: 75,
            width: 5,
            height: 4,
        };
        assert_eq!(
            nested_click_point(&inner, &outer, placed, stage, (1, 0)),
            Ok((3, 1))
        );
        assert_eq!(
            nested_click_point(&captured(18, "window"), &outer, placed, stage, (1, 0)),
            Err("nested_frame_changed")
        );
        assert_eq!(
            nested_click_point(
                &inner,
                &outer,
                StagePlacement { x: 4, ..placed },
                stage,
                (1, 0)
            ),
            Err("nested_target_changed")
        );
    }
}
