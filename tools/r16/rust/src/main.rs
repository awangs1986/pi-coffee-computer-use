// One scheduler per interactive login worker. Only normalized window metadata
// crosses this boundary. No raw desktop image, credentials or stderr payload.
use serde_json::{json, Value};
use std::io::{self, BufRead, Read, Write};

type Reply = Result<Value, &'static str>;
const VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX: u64 = 2 * 1024 * 1024;

fn choose(a: &Value) -> Reply {
    let query = a["query"].as_str().filter(|v| !v.is_empty()).ok_or("window_required")?;
    let rows = a["rows"].as_array().ok_or("invalid_candidates")?;
    let mut best = 0;
    let mut indices = Vec::new();
    for (index, row) in rows.iter().enumerate() {
        let title = row["title"].as_str().ok_or("invalid_title")?;
        let app = row["app"].as_str().ok_or("invalid_app")?;
        let rank = if title == query { 3 }
            else if app.trim_end_matches(".exe") == query.trim_end_matches(".exe") { 2 }
            else if title.contains(query) { 1 }
            else { continue };
        if rank > best {
            indices.clear();
            best = rank;
        }
        if rank == best { indices.push(index); }
    }
    Ok(json!({"indices":indices, "engine":"rust", "version":VERSION}))
}

#[derive(Default)]
struct Scheduler { opened: bool }
impl Scheduler {
    fn handle(&mut self, msg: &Value) -> Reply {
        match msg["name"].as_str() {
            Some("open") if !self.opened => {
                self.opened = true;
                Ok(json!({"version":VERSION,"protocol":1,"engine":"rust"}))
            }
            Some("select") if self.opened => choose(&msg["args"]),
            _ => Err("unsupported_operation")
        }
    }
}
fn main() -> io::Result<()> {
    let mut scheduler = Scheduler::default();
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    let mut buffer = Vec::new();
    loop {
        buffer.clear();
        let n = input.by_ref().take(MAX + 1).read_until(b'\n', &mut buffer)?;
        if n == 0 || n as u64 > MAX || buffer.last()!=Some(&b'\n') { break; }
        let msg: Value = match serde_json::from_slice(&buffer) { Ok(m)=>m,Err(_)=>break };
        let Some(id) = msg["id"].as_u64() else { break };
        let response = match scheduler.handle(&msg) {
            Ok(result) => json!({"id":id,"result":result}),
            Err(reason) => json!({"id":id,"error":reason})
        };
        serde_json::to_writer(&mut output,&response)?;
        output.write_all(b"\n")?;
        output.flush()?;
    }
    Ok(())
}
