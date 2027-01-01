//! Help the caller choose the next action. These hints never grant authority.
use cu_core::protocol::Mode;
use serde_json::{json, Value};

pub fn next(view: &Value, mode: Mode, pending: bool, fallback: bool) -> Value {
    let hint = |route: &str, reason: &str, actions: Value| json!({"route":route,"reason":reason,"actions":actions,"canReplay":false});
    if pending {
        return hint("blocked", "resolve_previous_outcome", json!([]));
    }
    if mode == Mode::View {
        return hint("observe", "view_only", json!(["inspect"]));
    }
    if view["access"] != "control" {
        return hint(
            "control",
            "inspect_selected_id_with_request_control",
            json!(["inspect"]),
        );
    }
    if mode == Mode::Control && view["launchRef"].is_string() {
        return hint("launch", "observed_installation", json!(["launch"]));
    }
    let background: Vec<_> = ["set", "invoke", "select"]
        .into_iter()
        .filter(|op| {
            view["controls"].as_array().is_some_and(|items| {
                items.iter().any(|item| {
                    item["enabled"] != false
                        && item["actions"]
                            .as_array()
                            .is_some_and(|ops| ops.iter().any(|v| v == *op))
                })
            })
        })
        .collect();
    if !fallback && !background.is_empty() {
        return hint("background", "semantic_control", json!(background));
    }
    if mode == Mode::Background {
        return hint("blocked", "background_unavailable", json!([]));
    }
    let commands = view["commands"].clone();
    if commands.as_array().is_none_or(Vec::is_empty) {
        return hint("observe", "inspect_again", json!(["inspect"]));
    }
    let mut result = hint(
        "foreground",
        if fallback {
            "background_unavailable"
        } else {
            "use_observed_commands"
        },
        commands,
    );
    result["instruction"]=json!("Use only offered commands. After activate inspect this ID again with requestControl and a region. Use fresh frame and local x,y. Append waitChange after click, doubleClick, drag or scroll. Never replay uncertain input.");
    result
}
