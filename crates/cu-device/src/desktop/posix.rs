use super::{addressable_element, elements, normalize, same, visible_value, Desktop, Window};
use crate::platform::WindowIdentity;
use crate::posix_processes::{birth, Started};
use cu_core::document::{encoding_of, Subject};
use cu_core::posix_apps::Program;
use serde_json::{json, Value};
use std::time::{Duration, Instant};

impl Desktop {
    pub fn track_new_windows(&mut self, journal: &cu_core::device_log::DeviceJournal) {
        // The first response can be a launch or a list of same-title choices,
        // long before the Host selects a window and asks for its text.
        let mut snapshot = None;
        for known in self
            .known
            .values_mut()
            .filter(|w| w.closed_on_registration.is_none())
        {
            let closed = snapshot.get_or_insert_with(|| {
                std::sync::Arc::new(journal.closed_operations().unwrap_or_default())
            });
            known.closed_on_registration = Some(closed.clone());
        }
    }

    pub fn reopened_text(
        &mut self,
        reference: &str,
        operation: &str,
    ) -> Result<(Subject, String), &'static str> {
        let (window, refs) = self.text_view.as_ref().ok_or("inspect_first")?;
        // Re-observing a previously registered editor cannot make it a new object.
        if self
            .known
            .get(&window.id)
            .and_then(|known| known.closed_on_registration.as_ref())
            .is_none_or(|closed| !closed.contains(operation))
        {
            return Err("document_changed");
        }
        let target = window.clone();
        let element = refs.get(reference).cloned().ok_or("control_changed")?;
        let state = self.read_document_state(&target.window, target.identity, None)?;
        let text = element
            .locate(&state)
            .and_then(visible_value)
            .and_then(Value::as_str)
            .ok_or("readback_missing")?;
        Ok((target.subject(), text.to_owned()))
    }

    pub fn confirms_saved_subject(
        &mut self,
        original: &Subject,
        filename: &str,
        sha256: &str,
    ) -> Result<bool, &'static str> {
        for window in self.window_roster()? {
            let Ok(identity) = self.seat.window(window.pid, window.window_id) else {
                continue;
            };
            if identity.owner != 0
                || Subject::new(window.pid, identity.birth, window.window_id, None) != *original
            {
                continue;
            }
            let state = self.read_document_state(&window, identity, Some(filename))?;
            return Ok(saved_text_matches(&state, sha256));
        }
        Ok(false)
    }

    fn read_document_state(
        &mut self,
        window: &Window,
        original: WindowIdentity,
        saved_filename: Option<&str>,
    ) -> Result<Value, &'static str> {
        if saved_filename.is_some_and(|name| !title_matches(name, &window.title)) {
            return Err("document_changed");
        }
        if window.ambiguous {
            return Err("window_identity_ambiguous");
        }
        let pid = window.pid;
        let id = window.window_id;
        let state = self.observe_window(
            json!({"pid":pid,"window_id":id,"tree_format":"both","include_accessibility_tree":true,
                "include_screenshot":false,"timeout_ms":6500}),
            pid,
            id,
        )?;
        if saved_filename.is_none() || self.process_scoped_windows() {
            self.target_roster(window)?;
        }
        // Reopen has a trusted opened path and a closed-save witness. Fixed
        // titles are valid, but the observed window must still be the same.
        let title_current = match saved_filename {
            Some(name) => state["window_title"]
                .as_str()
                .is_some_and(|title| title_matches(name, title)),
            None => state
                .get("window_title")
                .is_none_or(|title| title == &window.title),
        };
        if !title_current
            || !self.session_current()
            || !self
                .seat
                .window(pid, id)
                .is_ok_and(|identity| same(identity, original))
        {
            return Err("document_changed");
        }
        Ok(state)
    }

    pub fn app_absent(&mut self, program: &(String, Program)) -> Result<(), &'static str> {
        let name = normalize(&program.0);
        if self.window_roster()?.iter().any(|row| {
            (normalize(&row.app_name) == name || normalize(&row.title) == name)
                && self.seat.window(row.pid, row.window_id).is_ok()
        }) {
            return Err("already_running");
        }
        Ok(())
    }

    pub fn start_posix_application(
        &self,
        program: &(String, Program),
    ) -> Result<Option<Started>, &'static str> {
        if !self.session_current() {
            return Err("desktop_session_changed");
        }
        #[cfg(target_os = "linux")]
        let environment = match &self.seat {
            crate::platform::Seat::Virtual(seat) => return seat.launch(&program.0),
            crate::platform::Seat::Original(seat) => seat.driver_environment(),
        };
        #[cfg(target_os = "macos")]
        let environment = None;
        let mut child = crate::posix_launch::start(&program.1, environment, || self.active())?;
        let started = Started::identify(child.id());
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(started)
    }

    pub fn await_posix_application(&mut self, started: Started) -> Result<Value, &'static str> {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            if Instant::now() >= deadline || birth(started.pid) != Some(started.birth) {
                return Err("launch_unconfirmed");
            }
            let mut windows = Vec::new();
            for row in self
                .window_roster()?
                .iter()
                .filter(|row| row.pid == started.pid)
            {
                if self
                    .seat
                    .window(row.pid, row.window_id)
                    .is_ok_and(|id| id.birth == started.birth)
                {
                    windows.push(
                        json!({"id":self.register(row)?,"title":row.title,"app":row.app_name}),
                    );
                }
            }
            if !windows.is_empty()
                && self.session_current()
                && birth(started.pid) == Some(started.birth)
            {
                return Ok(if windows.len() == 1 {
                    json!({"status":"verified","dispatch":"sent","effect":"window_opened","windowId":windows[0]["id"]})
                } else {
                    json!({"status":"verified","dispatch":"sent","effect":"windows_opened","windows":windows,
                        "windowCount":windows.len(),"requiresSelection":true})
                });
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
}

fn title_matches(filename: &str, title: &str) -> bool {
    normalize(title)
        .strip_prefix(&normalize(filename))
        .is_some_and(|suffix| {
            suffix.is_empty()
                || [" - ", " – ", " — "]
                    .iter()
                    .any(|separator| suffix.starts_with(separator))
        })
}

fn saved_text_matches(state: &Value, sha256: &str) -> bool {
    let mut matching = elements(state).filter(|element| {
        let role = element["role"].as_str().map(normalize).unwrap_or_default();
        matches!(
            role.as_str(),
            "text" | "text area" | "document" | "axtextarea"
        ) && addressable_element(state, element)
            && visible_value(element)
                .and_then(Value::as_str)
                .is_some_and(|text| encoding_of(text, sha256).is_some())
    });
    matching.next().is_some() && matching.next().is_none()
}

#[cfg(test)]
mod tests {
    use super::*;
    use cu_core::journal::digest;

    #[test]
    fn save_recovery_requires_a_complete_document_control_with_the_saved_bytes() {
        let text = "保存后的正文";
        let sha256 = digest(text.as_bytes());
        let state = |role, truncated, incomplete, protected| {
            json!({
                "elements_truncated":incomplete,
                "snapshot_id":"s1",
                "elements":[{"role":role,"value":text,"value_truncated":truncated,
                    "is_protected":protected,"element_index":1,"element_token":"s1:1"}]
            })
        };
        assert!(saved_text_matches(
            &state("text", false, false, false),
            &sha256
        ));
        assert!(saved_text_matches(
            &state("AXTextArea", false, false, false),
            &sha256
        ));
        assert!(!saved_text_matches(
            &state("button", false, false, false),
            &sha256
        ));
        assert!(!saved_text_matches(
            &state("text", true, false, false),
            &sha256
        ));
        assert!(!saved_text_matches(
            &state("text", false, true, false),
            &sha256
        ));
        assert!(!saved_text_matches(
            &state("text", false, false, true),
            &sha256
        ));
        assert!(!saved_text_matches(
            &state("text", false, false, false),
            &digest(b"old text")
        ));
    }
}
