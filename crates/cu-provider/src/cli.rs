//! Turns CLI commands into requests on the already-authorized session.
use super::{refused, required_id, Broker, Provider, Request};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::Write;

pub(super) struct Binding {
    receipt_id: Option<String>,
    selected: Option<String>,
    view: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Command {
    name: String,
    args: Value,
}

impl Provider {
    pub(super) fn open_cli(
        &mut self,
        broker: &mut Broker<impl Write>,
        args: &Value,
    ) -> Result<Value, &'static str> {
        self.check(broker)?;
        if self.cli.is_some() {
            return Err("cli_already_bound");
        }
        let receipt_id = args
            .get("receiptId")
            .map(required_id)
            .transpose()?
            .map(str::to_owned);
        self.control_view = None;
        self.cli = Some(Binding {
            receipt_id,
            selected: None,
            view: None,
        });
        Ok(json!({"bound":true}))
    }

    pub(super) fn call_cli(
        &mut self,
        broker: &mut Broker<impl Write>,
        command: Value,
    ) -> Result<Value, &'static str> {
        let Some(mut binding) = self.cli.take() else {
            return Ok(refused("invalid_session"));
        };
        let result = self.cli_command(broker, &mut binding, command);
        self.cli = Some(binding);
        Ok(result.unwrap_or_else(refused))
    }

    fn cli_command(
        &mut self,
        broker: &mut Broker<impl Write>,
        binding: &mut Binding,
        command: Value,
    ) -> Result<Value, &'static str> {
        let Command { name, mut args } =
            serde_json::from_value(command).map_err(|_| "invalid_arguments")?;
        let fields = args.as_object().ok_or("invalid_arguments")?;
        if !matches!(name.as_str(), "inspect" | "run") && !fields.is_empty()
            || fields.contains_key("operationId")
        {
            return Err("invalid_arguments");
        }
        self.check(broker)?;
        match name.as_str() {
            "status" => self.handle(
                broker,
                Request {
                    id: None,
                    name,
                    args,
                },
            ),
            "inspect" => {
                binding.view = None;
                let control = args["requestControl"] == true || args["request_control"] == true;
                if control
                    && (binding.selected.is_none()
                        || args["window"].as_str() != binding.selected.as_deref())
                {
                    return Err("inspect_first");
                }
                binding.selected = None;
                let report = json!({"requestControl":control});
                let mut reply = self.inspect(broker, args).unwrap_or_else(refused);
                if reply["status"] == "ok" {
                    binding.selected = reply["result"]["windowId"].as_str().map(str::to_owned);
                    if control && reply["result"]["access"] == "control" {
                        binding.view = self.control_view.clone();
                    }
                }
                self.pressure_reminder(broker, &mut reply);
                self.record_report("inspect", &report, &mut reply);
                Ok(reply)
            }
            "run" => {
                let view = binding.view.take().ok_or("control_required")?;
                if args["base"] != view {
                    return Err("control_required");
                }
                let operation = operation_id()?;
                args["operationId"] = json!(operation);
                let mut reply = self.run_write(broker, args).unwrap_or_else(refused);
                if reply["result"]["dispatch"] != "not_sent" {
                    binding.receipt_id = None;
                }
                self.pressure_reminder(broker, &mut reply);
                self.record_report("run", &json!({"operationId":operation}), &mut reply);
                Ok(reply)
            }
            "receipt" | "reconcile" => {
                if binding.receipt_id.is_none() && self.last_operation.is_none() {
                    binding.receipt_id = self
                        .journal
                        .as_ref()
                        .ok_or("invalid_binding")?
                        .pending_operation_id()
                        .map_err(|error| error.reason())?;
                }
                let id = binding
                    .receipt_id
                    .clone()
                    .or_else(|| {
                        self.last_operation
                            .as_ref()?
                            .get("id")?
                            .as_str()
                            .map(str::to_owned)
                    })
                    .ok_or("no_operation")?;
                let reconciliation = if name == "reconcile" {
                    Some(
                        self.reconcile(broker, &id)
                            .unwrap_or_else(|reason| json!({"settled":false,"reason":reason})),
                    )
                } else {
                    None
                };
                let mut reply = self.receipt(broker, &id).unwrap_or_else(refused);
                if let Some(reconciliation) = reconciliation {
                    reply["result"]["reconciliation"] = reconciliation;
                }
                Ok(reply)
            }
            "stop" => {
                let mut receipt = self.close(broker);
                if let Some(fields) = receipt.as_object_mut() {
                    fields.remove("_event");
                }
                let reason = if receipt["confirmed"] != true {
                    Some("stop_unknown")
                } else if receipt["displayReturned"] == false {
                    Some("display_return_unconfirmed")
                } else {
                    None
                };
                let mut reply = json!({"status":if reason.is_some() { "error" } else { "ok" },
                    "phase":"cleanup", "result":receipt});
                if let Some(reason) = reason {
                    reply["reason"] = json!(reason);
                }
                Ok(reply)
            }
            _ => Err("unsupported_tool"),
        }
    }
}

fn operation_id() -> Result<String, &'static str> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|_| "operation_id_unavailable")?;
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    Ok(format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    ))
}
