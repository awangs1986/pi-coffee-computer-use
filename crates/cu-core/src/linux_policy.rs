//! Optional Linux virtual desktop settings supplied by an authorized Host.
use crate::protocol::Mode;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Desktop {
    #[default]
    Xfce,
    GnomeX11,
    KdeX11,
    GnomeWayland,
    KdeWayland,
}

impl Desktop {
    pub fn name(self) -> &'static str {
        match self {
            Self::Xfce => "xfce",
            Self::GnomeX11 => "gnome-x11",
            Self::KdeX11 => "kde-x11",
            Self::GnomeWayland => "gnome-wayland",
            Self::KdeWayland => "kde-wayland",
        }
    }

    pub fn wayland(self) -> bool {
        matches!(self, Self::GnomeWayland | Self::KdeWayland)
    }
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Display {
    #[default]
    Original,
    Virtual,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VirtualPolicy {
    #[serde(default)]
    pub allow_virtual: bool,
    #[serde(default)]
    pub display: Display,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub when_logged_out: Option<Display>,
    #[serde(default)]
    pub desktop: Desktop,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_seconds: Option<u64>,
    #[serde(default)]
    pub allow_kwin_capture: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kwin_helper: Option<KwinHelper>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub startup: Vec<Startup>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct KwinHelper {
    pub path: PathBuf,
    pub sha256: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Startup {
    pub executable: PathBuf,
    #[serde(default)]
    pub args: Vec<String>,
}

impl VirtualPolicy {
    pub fn validate(&self, mode: Mode) -> Result<(), &'static str> {
        if !self.allow_virtual {
            return Err("virtual_not_authorized");
        }
        if self.display != Display::Virtual && self.when_logged_out != Some(Display::Virtual) {
            return Err("invalid_display");
        }
        if !self.startup.is_empty() && mode != Mode::Control {
            return Err("startup_not_authorized");
        }
        if self.startup.iter().any(|item| {
            !item.executable.is_absolute() || item.args.iter().any(|arg| arg.contains('\0'))
        }) {
            return Err("invalid_virtual_program");
        }
        if self.kwin_helper.as_ref().is_some_and(|helper| {
            self.desktop != Desktop::KdeWayland
                || !self.allow_kwin_capture
                || !helper.path.is_absolute()
                || !crate::journal::valid_instance(&helper.sha256)
        }) {
            return Err("invalid_kwin_helper");
        }
        Ok(())
    }
}
