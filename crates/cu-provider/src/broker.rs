//! Protocol between the Rust Provider and the process that already holds
//! the user's authorized SSH and desktop capabilities.
use cu_core::frame::{read_frame, write_frame, REQUEST_LIMIT, RESPONSE_LIMIT};
use cu_core::protocol::Request;
use serde_json::{json, Value};
use std::io::{self, BufReader, Read, Write};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

enum Incoming {
    Command(Request),
    Answer(Value),
    Cancel,
}

pub struct Broker<W> {
    messages: Receiver<Incoming>,
    output: W,
    sequence: u64,
    cancelled: bool,
    deferred_close: Option<Request>,
    background_check: bool,
    waiting_command: Option<Request>,
    expired: std::collections::VecDeque<u64>,
}

pub enum Event {
    Command(Request),
    Idle,
    Cancelled,
    Disconnected,
}

impl<W: Write> Broker<W> {
    pub fn new(input: impl Read + Send + 'static, output: W) -> Self {
        let (sender, messages) = mpsc::sync_channel(2);
        std::thread::spawn(move || {
            let mut input = BufReader::new(input);
            let mut frame = Vec::new();
            while let Ok(true) = read_frame(&mut input, &mut frame, RESPONSE_LIMIT) {
                let Ok(value) = serde_json::from_slice::<Value>(&frame) else {
                    break;
                };
                let message =
                    if value["cancel"] == true && value.as_object().map_or(0, |v| v.len()) == 1 {
                        Incoming::Cancel
                    } else if let Some(answer) = value.get("answer") {
                        Incoming::Answer(answer.clone())
                    } else {
                        if frame.len() >= REQUEST_LIMIT {
                            break;
                        }
                        let Ok(request) = serde_json::from_value::<Request>(value) else {
                            break;
                        };
                        if !request.valid() || request.id.is_none() {
                            break;
                        }
                        Incoming::Command(request)
                    };
                if sender.send(message).is_err() {
                    break;
                }
            }
        });
        Self {
            messages,
            output,
            sequence: 0,
            cancelled: false,
            deferred_close: None,
            background_check: false,
            waiting_command: None,
            expired: Default::default(),
        }
    }

    pub fn next(&mut self) -> Event {
        if let Some(request) = self.deferred_close.take() {
            return Event::Command(request);
        }
        if let Some(request) = self.waiting_command.take() {
            return Event::Command(request);
        }
        loop {
            return match self.messages.recv_timeout(Duration::from_secs(7)) {
                Ok(Incoming::Answer(ref answer)) if self.expired_answer(answer) => continue,
                Ok(Incoming::Command(request)) => Event::Command(request),
                Ok(Incoming::Cancel) => {
                    self.cancelled = true;
                    Event::Cancelled
                }
                Err(RecvTimeoutError::Timeout) => Event::Idle,
                Ok(Incoming::Answer(_)) | Err(RecvTimeoutError::Disconnected) => {
                    Event::Disconnected
                }
            };
        }
    }

    fn expired_answer(&mut self, answer: &Value) -> bool {
        let Some(pos) = self.expired.iter().position(|&id| answer["id"] == id) else {
            return false;
        };
        self.expired.remove(pos);
        true
    }

    pub fn cancelled(&self) -> bool {
        self.cancelled
    }

    pub fn during_idle_check(&mut self, check: impl FnOnce(&mut Self)) {
        self.background_check = true;
        check(self);
        self.background_check = false;
    }

    pub fn send(&mut self, message: &Value) -> io::Result<()> {
        write_frame(&mut self.output, message, RESPONSE_LIMIT)
    }

    pub fn host(
        &mut self,
        method: &str,
        args: Value,
        timeout: Duration,
    ) -> Result<Value, &'static str> {
        self.sequence += 1;
        let id = self.sequence;
        self.send(&json!({"callback":{"id":id,"method":method,"args":args}}))
            .map_err(|_| "host_disconnected")?;
        let until = Instant::now() + timeout;
        while let Some(left) = until.checked_duration_since(Instant::now()) {
            let incoming = match self.messages.recv_timeout(left) {
                Ok(message) => message,
                Err(RecvTimeoutError::Timeout) => break,
                Err(_) => return Err("host_disconnected"),
            };
            match incoming {
                Incoming::Answer(ref answer) if self.expired_answer(answer) => continue,
                Incoming::Answer(answer) if answer["id"] == id => {
                    if answer.get("error").is_some() {
                        return Err("host_callback_failed");
                    }
                    return answer.get("result").cloned().ok_or("host_invalid_reply");
                }
                Incoming::Answer(_) => return Err("host_reply_mismatch"),
                Incoming::Cancel => self.cancelled = true,
                Incoming::Command(request)
                    if matches!(request.name.as_str(), "close" | "retire")
                        && request.args == json!({})
                        && self.deferred_close.is_none() =>
                {
                    // The Host may ask for final receipts while cancellation
                    // is still waiting for its device stop acknowledgement.
                    self.deferred_close = Some(request);
                }
                Incoming::Command(request)
                    if self.background_check && self.waiting_command.is_none() =>
                {
                    // An idle display check may overlap the next Host call.
                    // Keep it until the check finishes without reserving input.
                    self.waiting_command = Some(request);
                }
                Incoming::Command(request) => {
                    self.send(&json!({"id":request.id,"error":"desktop_busy"}))
                        .map_err(|_| "host_disconnected")?;
                }
            }
        }
        if self.expired.len() >= 8 {
            self.expired.pop_front();
        }
        self.expired.push_back(id);
        Err("host_callback_unconfirmed")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn late_answer_is_not_the_next_operations_result() {
        let input =
            b"{\"answer\":{\"id\":1,\"result\":false}}\n{\"answer\":{\"id\":2,\"result\":true}}\n";
        let mut broker = Broker::new(&input[..], Vec::new());
        assert_eq!(
            broker.host("display.active", json!({}), Duration::ZERO),
            Err("host_callback_unconfirmed")
        );
        assert_eq!(
            broker.host("current", json!({}), Duration::from_secs(1)),
            Ok(json!(true))
        );
    }
    #[test]
    fn oversized_command_is_rejected_even_if_it_fits_an_answer() {
        let frame = json!({"id":1,"name":"inspect","args":{"window":"z".repeat(2*1024*1024)}})
            .to_string()
            + "\n";
        let mut broker = Broker::new(std::io::Cursor::new(frame), Vec::new());
        assert!(matches!(broker.next(), Event::Disconnected));
    }
    #[test]
    fn a_command_waits_for_an_idle_display_check() {
        let input = concat!(
            "{\"id\":1,\"name\":\"inspect\",\"args\":{\"window\":\"Document\"}}\n",
            "{\"answer\":{\"id\":1,\"result\":true}}\n",
        );
        let mut broker = Broker::new(input.as_bytes(), Vec::new());
        broker.during_idle_check(|broker| {
            assert_eq!(
                broker.host("current", json!({}), Duration::from_secs(1)),
                Ok(json!(true))
            );
        });
        assert!(matches!(broker.next(), Event::Command(request)
            if request.id == Some(1) && request.name == "inspect"));
        assert!(!String::from_utf8(broker.output)
            .unwrap()
            .contains("desktop_busy"));
    }

    #[test]
    fn retirement_waits_for_cleanup_while_other_requests_receive_busy() {
        let input = concat!(
            "{\"cancel\":true}\n",
            "{\"id\":1,\"name\":\"retire\"}\n",
            "{\"id\":2,\"name\":\"run\"}\n",
            "{\"answer\":{\"id\":1,\"result\":{\"confirmed\":true}}}\n",
        );
        let mut broker = Broker::new(input.as_bytes(), Vec::new());
        assert!(matches!(broker.next(), Event::Cancelled));
        assert_eq!(
            broker.host("device.release", json!({}), Duration::from_secs(1)),
            Ok(json!({"confirmed":true})),
        );
        assert!(
            matches!(broker.next(), Event::Command(request) if request.name == "retire" && request.id == Some(1))
        );
        let output = String::from_utf8(broker.output).unwrap();
        assert!(output.contains(r#"{"error":"desktop_busy","id":2}"#));
        assert!(!output.contains(r#"{"error":"desktop_busy","id":1}"#));
    }
}
