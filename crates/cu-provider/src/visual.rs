//! Pixel authority belongs to the exact observation delivered to this client.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};

pub fn pixel(op: &Value) -> bool {
    matches!(
        op.as_str(),
        Some("click" | "doubleClick" | "scroll" | "drag")
    )
}
fn remove_frame(r: &mut Value) {
    if let Some(o) = r.as_object_mut() {
        o.remove("frame");
    }
    if let Some(list) = r["commands"].as_array_mut() {
        list.retain(|op| !pixel(op));
    }
    if r["visual"].is_object() {
        r["visual"]["clickable"] = json!(false);
        r["visual"]["canWatch"] = json!(false);
    }
}
pub fn strip(r: &mut Value) {
    remove_frame(r);
    if let Some(o) = r.as_object_mut() {
        o.remove("image");
    }
    if r["capabilities"].is_object() {
        r["capabilities"]["image"] = json!(false);
    }
}
pub struct Observation {
    window: Value,
    region: Option<Value>,
    requested: bool,
    enabled: bool,
}
impl Observation {
    pub fn prepare(req: &mut Value, enabled: bool) -> Result<Self, &'static str> {
        let region = req.get("region").cloned();
        if let Some(r) = &region {
            let num = |k: &str| {
                r[k].as_u64()
                    .filter(|&v| v <= 32768)
                    .ok_or("invalid_region")
            };
            let (w, h) = (num("width")?, num("height")?);
            if !r.as_object().is_some_and(|o| o.len() == 4)
                || w == 0
                || h == 0
                || w * h > 320000
                || num("x")? + w > 32768
                || num("y")? + h > 32768
            {
                return Err("invalid_region");
            }
        }
        let requested = req["image"] == true || region.is_some();
        if !enabled {
            if let Some(o) = req.as_object_mut() {
                o.remove("region");
                o.remove("image");
            }
        }
        Ok(Self {
            window: req["window"].clone(),
            region,
            requested,
            enabled,
        })
    }
    pub fn deliver(self, r: &mut Value, control: bool) -> Option<String> {
        if !r.is_object() {
            return None;
        }
        let valid = self.enabled
            && self.requested
            && r["status"] == "observed"
            && r["image"]["data"].as_str().is_some_and(|s| !s.is_empty())
            && self.region.as_ref().is_none_or(|region| {
                r["visual"]["region"] == *region && crop_matches(&r["image"], region)
            });
        if !valid {
            strip(r);
            if self.requested && r["imageReason"].is_null() {
                r["imageReason"] = json!(if self.enabled {
                    "image_unavailable"
                } else {
                    "images_disabled"
                });
            }
            return None;
        }
        if control
            && self.region.is_some()
            && r["access"] == "control"
            && r["windowId"] == self.window
            && r["visual"]["source"] == "cua"
            && r["visual"]["focused"] == true
            && r["visual"]["clickable"] == true
            && super::nonempty(&r["view"])
            && super::nonempty(&r["frame"])
        {
            return r["frame"].as_str().map(str::to_owned);
        }
        remove_frame(r);
        None
    }
}
fn crop_matches(image: &Value, r: &Value) -> bool {
    if image["mimeType"] != "image/png" {
        return false;
    }
    let Ok(data) = STANDARD.decode(image["data"].as_str().unwrap_or_default()) else {
        return false;
    };
    if !data.ends_with(b"\x00\x00\x00\x00IEND\xaeB\x60\x82") {
        return false;
    }
    let Ok(mut reader) = png::Decoder::new(data.as_slice()).read_info() else {
        return false;
    };
    if r["width"] != reader.info().width || r["height"] != reader.info().height {
        return false;
    }
    reader
        .next_frame(&mut vec![0; reader.output_buffer_size()])
        .is_ok()
        && reader.finish().is_ok()
}
