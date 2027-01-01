use super::{
    complete, elements, same, visible_value, Controls, Desktop, DocumentWindow, Documents, Element,
    Window,
};
use crate::windows_document::Program;
use cu_core::document::Subject;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};
use unicode_normalization::UnicodeNormalization;

pub struct OpenPlan {
    pub program: Program,
    previous: Vec<DocumentWindow>,
}

pub struct ReadView {
    window: DocumentWindow,
    refs: HashMap<String, Element>,
}

impl ReadView {
    pub(super) fn new(window: DocumentWindow, controls: &Controls) -> Self {
        let refs = controls
            .values
            .iter()
            .filter(|control| control["value"].is_string() && control["valueTruncated"] == false)
            .filter_map(|control| {
                let reference = control["id"].as_str()?;
                let element = &controls.references.get(reference)?.element;
                Some((reference.to_owned(), element.clone()))
            })
            .collect();
        Self { window, refs }
    }
}

impl Desktop {
    pub fn confirms_saved_subject(
        &mut self,
        original: &Subject,
        filename: &str,
        expected_text: Option<&str>,
    ) -> Result<bool, &'static str> {
        for row in self.reopen_roster()? {
            if !title_matches(filename, &row.title) {
                continue;
            }
            let Ok(identity) = self.seat.window(row.pid, row.window_id) else {
                continue;
            };
            let subject = Subject::new(row.pid, identity.birth, row.window_id, None);
            if identity.owner != 0 || subject.subject != original.subject {
                continue;
            }
            let (window, state) = self.document_snapshot(&row)?;
            if &window.subject() != original
                || !selected_document(&window.documents, filename)
                || !complete(&state)
            {
                return Ok(false);
            }
            let normalize = |text: &str| text.replace("\r\n", "\n").replace('\r', "\n");
            return Ok(expected_text.is_none_or(|expected| {
                let expected = normalize(expected);
                elements(&state).any(|node| {
                    node["value_truncated"] != true
                        && visible_value(node)
                            .and_then(Value::as_str)
                            .is_some_and(|text| {
                                normalize(text).trim_end_matches('\n')
                                    == expected.trim_end_matches('\n')
                            })
                })
            }));
        }
        Ok(false)
    }

    pub fn app_absent(&mut self, program: &Program) -> Result<(), &'static str> {
        self.before_application_launch(program).map(|_| ())
    }

    pub fn before_application_launch(
        &mut self,
        program: &Program,
    ) -> Result<HashSet<(u32, u64)>, &'static str> {
        let rows = self.window_roster()?;
        if rows
            .iter()
            .any(|row| program.matches_window(self.seat.session(), row.pid, row.window_id, None))
        {
            return Err("already_running");
        }
        Ok(rows
            .into_iter()
            .map(|row| (row.pid, row.window_id))
            .collect())
    }

    pub fn await_application(
        &mut self,
        program: &Program,
        previous: &HashSet<(u32, u64)>,
        activated: Option<u32>,
    ) -> Result<Value, &'static str> {
        let until = Instant::now() + Duration::from_millis(5500);
        while Instant::now() < until && self.session_current() {
            let mut windows = Vec::new();
            for row in self.window_roster()? {
                if previous.contains(&(row.pid, row.window_id)) {
                    continue;
                }
                let Ok(before) = self.seat.window(row.pid, row.window_id) else {
                    continue;
                };
                if before.owner != 0
                    || !program.matches_window(
                        self.seat.session(),
                        row.pid,
                        row.window_id,
                        activated,
                    )
                    || !self
                        .seat
                        .window(row.pid, row.window_id)
                        .is_ok_and(|after| same(before, after))
                {
                    continue;
                }
                windows
                    .push(json!({"id":self.register(&row)?,"title":row.title,"app":row.app_name}));
            }
            if !windows.is_empty() && self.session_current() {
                return Ok(if windows.len() == 1 {
                    json!({"status":"verified","dispatch":"sent","effect":"window_opened","windowId":windows[0]["id"]})
                } else {
                    json!({"status":"verified","dispatch":"sent","effect":"windows_opened","windows":windows,
                        "windowCount":windows.len(),"requiresSelection":true})
                });
            }
            std::thread::sleep(Duration::from_millis(120));
        }
        Err("launch_unconfirmed")
    }

    pub fn plan_reopen(&mut self, program: Program) -> Result<OpenPlan, &'static str> {
        self.invalidate_control();
        let mut previous = Vec::new();
        let mut found = false;
        let until = Instant::now() + Duration::from_millis(5500);
        for row in self.reopen_roster()? {
            if Instant::now() >= until {
                return Err("document_unavailable");
            }
            if !self.reopen_program_matches(&row, &program)? {
                continue;
            }
            let (window, _) = self.document_snapshot(&row)?;
            if window.is_modal() {
                continue;
            }
            found |= title_matches(program.name(), &row.title)
                || window
                    .documents
                    .names
                    .iter()
                    .any(|name| title_matches(program.name(), name));
            previous.push(window);
        }
        if found {
            return Err("document_already_open");
        }
        Ok(OpenPlan { program, previous })
    }

    pub fn await_opened(&mut self, plan: &OpenPlan) -> Result<DocumentWindow, &'static str> {
        let until = Instant::now() + Duration::from_millis(5500);
        while Instant::now() < until {
            let mut found = None;
            for row in self.reopen_roster()? {
                if Instant::now() >= until {
                    return Err("reopen_unconfirmed");
                }
                if !title_matches(plan.program.name(), &row.title)
                    || !self.reopen_program_matches(&row, &plan.program)?
                {
                    continue;
                }
                let (mut window, _) = self.document_snapshot(&row)?;
                if window.is_modal() || !selected_document(&window.documents, plan.program.name()) {
                    continue;
                }
                if let Some(old) = plan.previous.iter().find(|old| {
                    old.window.pid == row.pid
                        && old.window.window_id == row.window_id
                        && same(old.identity, window.identity)
                }) {
                    let Some(selected) = window.documents.selected else {
                        continue;
                    };
                    if !same_siblings(&old.documents, &window.documents, selected) {
                        continue;
                    }
                }
                if found.is_some() {
                    return Err("document_ambiguous");
                }
                window.id = self.register(&row)?;
                found = Some(window);
            }
            if let Some(window) = found {
                if self.session_current()
                    && self
                        .seat
                        .window(window.window.pid, window.window.window_id)
                        .is_ok_and(|identity| same(identity, window.identity))
                    && self.reopen_program_matches(&window.window, &plan.program)?
                {
                    self.observed.remove(&window.id);
                    return Ok(window);
                }
                return Err("desktop_session_changed");
            }
            std::thread::sleep(Duration::from_millis(180));
        }
        Err("reopen_unconfirmed")
    }

    pub fn read_reopened_value(
        &mut self,
        opened: &Subject,
        reference: &str,
    ) -> Result<String, &'static str> {
        let seen = self.read_view.as_ref().ok_or("inspect_first")?;
        if &seen.window.subject() != opened {
            return Err("document_changed");
        }
        let row = seen.window.window.clone();
        let control = seen.refs.get(reference).cloned().ok_or("control_changed")?;
        let (window, state) = self.document_snapshot(&row)?;
        if &window.subject() != opened {
            return Err("document_changed");
        }
        let text = control
            .locate(&state)
            .and_then(visible_value)
            .and_then(Value::as_str)
            .ok_or("readback_missing")?;
        Ok(text.to_owned())
    }

    fn reopen_roster(&mut self) -> Result<Vec<Window>, &'static str> {
        if !self.session_current() {
            return Err("binding_changed");
        }
        let state = self.driver.observe("list_windows", json!({}))?;
        if state["truncated"] == true {
            return Err("window_list_unavailable");
        }
        serde_json::from_value(state["windows"].clone()).map_err(|_| "window_list_unavailable")
    }

    fn reopen_program_matches(
        &self,
        row: &Window,
        program: &Program,
    ) -> Result<bool, &'static str> {
        match program.matches(self.seat.session(), row.pid) {
            Some(matches) => Ok(matches),
            None if title_matches(program.name(), &row.title) => Err("document_ambiguous"),
            None => Ok(false),
        }
    }

    fn document_snapshot(&mut self, row: &Window) -> Result<(DocumentWindow, Value), &'static str> {
        let before = self.seat.window(row.pid, row.window_id)?;
        let state = self.observe_window(
            json!({"pid":row.pid,"window_id":row.window_id,"tree_format":"both",
            "include_accessibility_tree":true,"include_screenshot":false,"timeout_ms":4000}),
            row.pid,
            row.window_id,
        )?;
        let after = self.seat.window(row.pid, row.window_id)?;
        if !same(before, after) || !self.session_current() {
            return Err("window_changed");
        }
        let documents = Documents::read(&state);
        if !documents.complete || !documents.names.is_empty() && !documents.can_close_selected() {
            return Err("document_ambiguous");
        }
        Ok((
            DocumentWindow {
                id: String::new(),
                window: row.clone(),
                identity: after,
                documents,
            },
            state,
        ))
    }
}

fn title_matches(file: &str, title: &str) -> bool {
    let norm = |text: &str| text.trim().nfc().collect::<String>().to_lowercase();
    let file = norm(file);
    let caption = norm(title);
    let matches_name = |name: &str| {
        caption.strip_prefix(name).is_some_and(|tail| {
            tail.is_empty()
                || [" - ", " – ", " — ", ". ", ", "]
                    .iter()
                    .any(|separator| tail.starts_with(separator))
        })
    };
    // Some editors omit the extension in the caption or tab name. The
    // calling paths separately verify the original window or launched editor.
    matches_name(&file)
        || std::path::Path::new(&file)
            .file_stem()
            .and_then(std::ffi::OsStr::to_str)
            .is_some_and(matches_name)
}

#[cfg(test)]
#[test]
fn captions_can_omit_the_extension_without_matching_another_extension_or_stem() {
    assert!(title_matches("Sample.v1.txt", "Sample.v1 - 编辑器"));
    assert!(title_matches("Sample.v1.txt", "Sample.v1.txt"));
    assert!(!title_matches("Sample.v1.txt", "Sample.v1.log - 编辑器"));
    assert!(!title_matches("Sample.v1.txt", "Sample.v10 - 编辑器"));
}

fn selected_document(documents: &Documents, name: &str) -> bool {
    documents.names.is_empty()
        || documents.selected.is_some_and(|index| {
            title_matches(name, &documents.names[index])
                && documents
                    .names
                    .iter()
                    .filter(|caption| title_matches(name, caption))
                    .count()
                    == 1
        })
}

fn same_siblings(before: &Documents, after: &Documents, selected: usize) -> bool {
    after.names.len() == before.names.len() + 1
        && after
            .names
            .iter()
            .enumerate()
            .filter(|(index, _)| *index != selected)
            .map(|(_, name)| name)
            .eq(before.names.iter())
}
