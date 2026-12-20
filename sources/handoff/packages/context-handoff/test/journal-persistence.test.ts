import { expect, it } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { confirmCommit, load, save, type Journal } from "../src/plugin/journal.js";
import { digest } from "../src/plugin/task-state.js";

function fixture(run: (ctx: ExtensionContext, file: string, row: Journal) => void) {
  const root = mkdtempSync(join(tmpdir(), "pi-journal-"));
  try {
    const file = join(root, "会话 $x ' &.jsonl");
    const session = "sample";
    const ctx = { cwd: join(root, "work"), sessionManager: {
      getSessionFile: () => file, getSessionId: () => session,
    }} as unknown as ExtensionContext;
    const entry = { type: "compaction", summary: "sample", details: { plugin: "pi-handoff" } };
    writeFileSync(file, JSON.stringify(entry) + "\n", { flag: "wx" });
    run(ctx, file, { version: 1, session, summaryHash: digest(entry.summary), phase: "prepared", continuation: "none" });
    expect(readdirSync(root).filter(name => name.endsWith(".tmp"))).toEqual([]);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

it("persists preparation and installation with the original journal format", () => {
  fixture((ctx, file, row) => {
    save(ctx, row);
    expect(load(ctx)).toEqual(row);
    const next = { ...row, phase: "installed" as const };
    save(ctx, next);
    expect(load(ctx)).toEqual(next);
    writeFileSync(file + ".handoff.json", "{}");
    expect(() => load(ctx)).toThrow(/Corrupt/);
  });
}, 30000);

it("syncs the original commit without rewriting history or accepting the wrong summary", () => {
  fixture((ctx, file, row) => {
    const original = readFileSync(file);
    expect(() => confirmCommit(ctx, "different")).toThrow(/missing or changed/);
    confirmCommit(ctx, row.summaryHash);
    expect(readFileSync(file)).toEqual(original);
  });
});

it("fails closed when the journal cannot be replaced", () => {
  fixture((ctx, file, row) => {
    mkdirSync(file + ".handoff.json");
    expect(() => save(ctx, row)).toThrow();
  });
}, 15000);
