//! The authorized host owns authentication and the client process. The
//! Provider decides when to borrow a display and what constitutes its return.
use crate::broker::Broker;
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::Write;
use std::time::{Duration, Instant};

const CALL: Duration = Duration::from_secs(12);
const POLL: Duration = Duration::from_millis(350);

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Policy {
    allow_login: bool,
    allow_reconnect: bool,
    rdp_probe: bool,
    allow_enable: bool,
}

#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
enum State {
    Active,
    Locked,
    Disconnected,
    Vacant,
    TakenOver,
    Unavailable,
}

#[derive(Clone, Deserialize, PartialEq, Eq)]
struct Sample {
    state: State,
    instance: Option<String>,
    client: Option<String>,
    locked: Option<bool>,
}

impl Sample {
    fn active(&self) -> bool {
        self.state == State::Active
            && self.locked != Some(true)
            && self
                .instance
                .as_deref()
                .is_some_and(|value| !value.trim().is_empty())
            && self
                .client
                .as_deref()
                .is_some_and(|value| !value.trim().is_empty())
    }

    fn replaced_by(&self, later: &Sample) -> bool {
        // WTSActive identifies a client even when its session is locked.
        later.client.is_some() && later.client != self.client
    }

    fn same_login(&self, other: &Sample) -> bool {
        self.instance
            .as_deref()
            .is_some_and(|value| !value.trim().is_empty())
            && self.instance == other.instance
    }

    fn returned(&self, later: &Sample) -> bool {
        later.locked == Some(true) && matches!(later.state, State::Disconnected | State::Locked)
            || self.state == State::Disconnected
                && self.locked == Some(false)
                && later.state == State::Disconnected
                && later.locked == Some(false)
    }
}

pub struct Display {
    policy: Policy,
    command: Option<String>,
    initial: Option<Sample>,
    active: Option<Sample>,
    may_have_started: bool,
    lost: bool,
}

fn current(broker: &mut Broker<impl Write>) -> Result<(), &'static str> {
    if broker.cancelled() || broker.host("current", json!({}), CALL)? != true || broker.cancelled()
    {
        return Err("binding_changed");
    }
    Ok(())
}

impl Display {
    pub fn new(policy: Policy) -> Self {
        Self {
            policy,
            command: None,
            initial: None,
            active: None,
            may_have_started: false,
            lost: false,
        }
    }

    // The authority belongs to the binding, not to a particular RPC stream.
    // Keep the prior client until the next probe, even if the stream died first.
    pub fn after_release(&mut self) {
        self.initial = None;
        self.may_have_started = false;
    }

    pub fn lost(&self) -> bool {
        self.lost
    }

    pub fn started(&self) -> bool {
        self.may_have_started
    }
    pub fn new_login(&self) -> bool {
        self.initial
            .as_ref()
            .is_some_and(|s| s.state == State::Vacant)
    }
    pub fn set_command(&mut self, command: Option<&str>) {
        self.command = command.map(str::to_owned);
    }

    fn probe(
        &self,
        broker: &mut Broker<impl Write>,
        returning: bool,
        budget: Duration,
    ) -> Result<Sample, &'static str> {
        let reply = broker.host(
            "display.probe",
            json!({"returning":returning,"command":self.command}),
            budget,
        )?;
        serde_json::from_value(reply).map_err(|_| "display_unavailable")
    }

    fn unchanged(
        &self,
        broker: &mut Broker<impl Write>,
        original: &Sample,
    ) -> Result<(), &'static str> {
        current(broker)?;
        if self.probe(broker, false, CALL)? != *original {
            return Err("desktop_session_changed");
        }
        current(broker)
    }

    pub fn prepare(
        &mut self,
        broker: &mut Broker<impl Write>,
        expected_instance: Option<&str>,
    ) -> Result<String, &'static str> {
        current(broker)?;
        let original = self.probe(broker, false, CALL)?;
        current(broker)?;
        if expected_instance.is_some_and(|expected| original.instance.as_deref() != Some(expected))
        {
            return Err("login_changed");
        }
        if self.lost
            || original.state == State::TakenOver
            || self
                .active
                .as_ref()
                .is_some_and(|old| old.replaced_by(&original))
        {
            self.lost = true;
            return Err("desktop_taken_over");
        }
        if original.active() {
            self.active = Some(original.clone());
            return original.instance.ok_or("display_unavailable");
        }
        let new_login = original.state == State::Vacant;
        if new_login {
            if !self.policy.allow_login || original.instance.is_some() {
                return Err("desktop_login_required");
            }
        } else if !self.policy.allow_reconnect
            || original.instance.as_deref().is_none_or(str::is_empty)
            || !matches!(original.state, State::Locked | State::Disconnected)
        {
            return Err(match original.state {
                State::Locked => "desktop_session_locked",
                State::Disconnected => "desktop_session_disconnected",
                _ => "display_unavailable",
            });
        }
        self.unchanged(broker, &original)?;
        if self.policy.rdp_probe {
            let state = broker.host("display.rdpProbe", json!({}), CALL)?;
            if state == "disabled" {
                if !self.policy.allow_enable {
                    return Err("desktop_rdp_disabled");
                }
                self.unchanged(broker, &original)?;
                broker.host("display.rdpEnable", json!({}), CALL)?;
                current(broker)?;
                if broker.host("display.rdpProbe", json!({}), CALL)? != "enabled" {
                    return Err("desktop_rdp_unconfirmed");
                }
            } else if state != "enabled" {
                return Err("desktop_rdp_unavailable");
            }
            self.unchanged(broker, &original)?;
        }
        let mut bytes = [0u8; 8];
        getrandom::fill(&mut bytes).map_err(|_| "display_unavailable")?;
        let label = format!("PC{:012x}", u64::from_be_bytes(bytes) & 0xffff_ffff_ffff);
        self.active = None;
        self.initial = Some(original.clone());
        self.may_have_started = true;
        let deadline = Instant::now() + Duration::from_secs(30);
        let started = broker.host(
            "display.start",
            json!({"client":label,"newLogin":new_login}),
            deadline.saturating_duration_since(Instant::now()),
        )?;
        if started != true {
            return Err("display_unavailable");
        }
        while let Some(left) = deadline.checked_duration_since(Instant::now()) {
            current(broker)?;
            if broker.host("display.active", json!({}), left.min(CALL))? != true {
                break;
            }
            let later = self.probe(broker, false, left.min(CALL))?;
            if later.state == State::TakenOver
                || !new_login && later.instance.is_some() && !original.same_login(&later)
                || later.active() && later.client.as_deref() != Some(&label)
            {
                self.lost = true;
                return Err("desktop_session_changed");
            }
            if later.active() {
                current(broker)?;
                self.active = Some(later.clone());
                return later.instance.ok_or("display_unavailable");
            }
            std::thread::sleep(POLL.min(left));
        }
        Err("display_unavailable")
    }

    pub fn valid(&mut self, broker: &mut Broker<impl Write>) -> Result<(), &'static str> {
        if self.lost {
            return Err("desktop_session_changed");
        }
        let expected = self.active.as_ref().ok_or("display_unavailable")?;
        if self.may_have_started && broker.host("display.active", json!({}), CALL)? != true {
            return Err("desktop_session_changed");
        }
        let sample = self.probe(broker, false, CALL)?;
        if sample.state == State::TakenOver
            || sample.instance.is_some() && !expected.same_login(&sample)
            || expected.replaced_by(&sample)
        {
            self.lost = true;
        }
        if self.lost || !sample.active() || !expected.same_login(&sample) {
            return Err("desktop_session_changed");
        }
        Ok(())
    }

    pub fn close(&mut self, broker: &mut Broker<impl Write>) -> Option<bool> {
        if !self.may_have_started {
            return None;
        }
        if broker.host("display.close", json!({}), CALL) != Ok(Value::Bool(true)) {
            return Some(false);
        }
        let reference = match (&self.initial, &self.active) {
            (Some(initial), Some(active)) => (initial, active),
            (Some(initial), None) if initial.instance.is_some() => (initial, initial),
            _ => return Some(false),
        };
        let deadline = Instant::now() + CALL;
        while let Some(left) = deadline.checked_duration_since(Instant::now()) {
            let Ok(sample) = self.probe(broker, true, left) else {
                break;
            };
            if sample.state == State::TakenOver || !reference.1.same_login(&sample) {
                break;
            }
            if reference.0.returned(&sample) {
                return Some(true);
            }
            if sample.active() && sample.client != reference.1.client {
                break;
            }
            std::thread::sleep(POLL.min(left));
        }
        Some(false)
    }
}
