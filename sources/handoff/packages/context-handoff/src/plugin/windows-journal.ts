import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { isAbsolute, join, toNamespacedPath } from "node:path";

// Windows cannot flush a read-only directory descriptor. Request a
// same-volume write-through replacement of the already flushed sibling.
// No shell expansion, dynamic command text, credential or history content.
const move = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -Namespace Coffee -Name Journal -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
[return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
public static extern bool MoveFileExW(string source, string destination, uint flags);
'@
if (![Coffee.Journal]::MoveFileExW($env:COFFEE_TEMP_FILE, $env:COFFEE_JOURNAL_FILE, 9)) { exit 1 }
[Console]::Write('committed')
`;

export function replaceWindowsJournal(source: string, destination: string) {
  const system = process.env.SystemRoot;
  if (!system || !isAbsolute(system)) throw new Error("Windows directory unavailable");
  const bin = join(system, "System32");
  const programs = process.env.ProgramFiles;
  const legacy = join(bin, "WindowsPowerShell", "v1.0", "powershell.exe");
  const exe = existsSync(legacy) ? legacy :
    programs && isAbsolute(programs) ? join(programs, "PowerShell", "7", "pwsh.exe") : undefined;
  if (!exe || !existsSync(exe)) throw new Error("Windows Handoff requires a system PowerShell installation");
  // MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH. Never fall back to
  // a copy or a second move when the first result is uncertain.
  const result = spawnSync(exe, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", move], {
    env: {
      SystemRoot: system, WINDIR: system, PATH: bin,
      TEMP: process.env.TEMP, TMP: process.env.TMP,
      COFFEE_TEMP_FILE: toNamespacedPath(source),
      COFFEE_JOURNAL_FILE: toNamespacedPath(destination),
    },
    cwd: bin, stdio: ["ignore", "pipe", "ignore"], windowsHide: true,
    timeout: 8000, maxBuffer: 1024, encoding: "utf8",
  });
  if (result.error || result.status !== 0 || result.stdout !== "committed")
    throw new Error("Windows Handoff journal replacement unconfirmed; recovery required");
}
