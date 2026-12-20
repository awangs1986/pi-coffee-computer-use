# PI Coffee Desktop Runner · Windows companion

## SSH transport in 0.5.6

On Windows PowerShell, the relay reads the redirected input handle directly without owning it. For acceptance, verify a delayed first frame on an actual OpenSSH connection after the device greeting. Local child-process pipes alone can pass even when redirected SSH input stalls.

PI Coffee can provision a versioned assistant and pinned runtimes using the selected SSH port. No installation of Codex on the Windows endpoint is required for the Coffee path. The Windows receiver and visible interactive helper exchange framed messages over a local user-restricted named pipe. The receiver checks the client session before relaying. No SSH shell input controls the desktop.

A batch can reference only unique controls from its original observation. Use a role and name selector when waiting for a new control. A changed recipient or interrupted readback stops dependent actions. Reobserve after any change of foreground window or input activity.

If Windows PowerShell is unavailable, the helper also checks PowerShell 7 under Program Files, the user's WindowsApps alias and absolute PATH directories. Probe a candidate before launching a script. Never retry a script after it has started.

Session selection checks WTS ownership independently of Explorer. An unlocked, identified login with a disconnected session or starting shell gets one passive recheck after 750 ms. A changed login or replaced shell stops dispatch. The interactive process checks visible monitor topology and the input desktop. A managed launch additionally pins the operator-attested SHA-256 of the shell instance.

The SSH receiver's `-Probe` still returns a single reason code. Add `-ProbeDetails` for JSON with `Reason`, `Connection`, `Lock`, `Ownership`, `Display` and separate opaque `Login` and Explorer `Instance` digests. A disconnected session may also be locked. Display stays unknown outside the matching interactive session. A matching account or active session confers no window access.

An observed window includes `capabilities` for controls, setters (`write`), menus, OCR, foreground activation, region and window images, coordinate clicks and display topology. Each reports `verified`, `unavailable`, `not_authorized`, `untested` or `unknown`. Only this observation supplies evidence. `writeCandidate` means a setter was advertised. Inspect never tries an input. A verified image still requires a fresh frame and a control grant for clicks.

While an existing grant and interactive session remain valid, visual failure can leave semantic controls available. A display-change event can end the grant. Lock, disconnect or uncertain session state stops observation. No disconnected-session content probe is enabled.

An isolated Notepad test harness can supply a synchronous `testDocument` observer to `OnDemand`. It must attest the live grant, exact owner, pristine saved test path and current phase (`saved`, `closed`, or `opening`). During opening it must attest the owned dialog and exact filename and Open button refs. Withdraw the permit if the active document changes, has unsaved edits, or any evidence becomes uncertain. The regular assistant has no such observer. Only use the returned `documentMenu` value for a single menu request, then inspect again. A request never proves closure or a read from disk.

Use an authorized active Windows console. A disconnected login or lock screen stops dispatch. Starting this package cannot log in or unlock a user. The status file is advisory only. Stop with the visible panel or Ctrl+Alt+F9. After losing a response, inspect the original operation before deciding what to do.

Use the locked ws package and pack-windows.py to produce coffee-055.zip or hcu-055.zip with --hcu. Preserve versioned digests and licenses. The optional COFFEE_ACCEPTANCE_OFFLINE_ROOT points to the pinned runtime bundle for offline tests. Keep the Host copy of ssh-wire.mjs byte-identical to this source.

The older setup below remains available for explicitly selected manual sharing.

This is the device half of the **PI Coffee** desktop plugin. It is published with
the Coffee packages, but is not a Pi extension. It does not require Pi, a
second model account, OpenSSH, WSL, or an inbound port on the desktop.

Use 0.3.0 with protocol v2. If you used the 0.1.0 preview, stop it, forget
the earlier pairing on both ends, install in a new directory and pair again.

## SSH-assisted desktops in Server 1.36

Ask Codex or Pi to check the application in an ordinary conversation. Use
`/sshme` for your own computer. Work tasks use the saved Windows test
computer. When the agent needs a window, confirm the request in the conversation.
Sign in to Windows and SSH as the same user. Each authenticated share creates
one empty random marker in the current user's LOCALAPPDATA/.coffee-desktop.
The Host checks its existence on the selected Windows SSH connection before
issuing a grant. Closing the socket removes this marker. A process crash may
leave an inert file. No file contents are read and an old name is never reused.
If verification fails, check the account and reconnect. A standalone Chat window
can still be shared without SSH. The command and transfer channels are
unchanged. Existing v2 pairings can be retained.

## Pair a computer

1. Use Windows 11 x64 with a logged-in, unlocked desktop and Node ≥22.19.
   In this directory run `npm ci`, or verify the supplied SHA-256 and run
   `npm install --global ./pi-coffee-desktop-runner-0.3.0.tgz`.
   [Configure the matching Server plugin](https://github.com/awangs1986/pi-coffee-server/blob/codex/desktop-router/docs/spec/computer-use-core.md)
   on the Linux host. Keep this workflow on a trusted private network.
2. From PI Coffee's top-left menu choose **桌面设备 → 生成配对码**.
   Run `node device.mjs pair` (installed command: `coffee-desktop pair`).
   Type the displayed WSS address, certificate fingerprint and single-use
   code at the prompts. Never paste them into a model prompt. Check the
   fingerprint against the Host operator's trusted copy.
3. Run `node device.mjs` or `coffee-desktop`. In the visible picker, select
   the application's main window. Leave input unchecked to share read-only.
   Keep the picker and console open. The title of the selected window is
   shared with your account. No other windows are listed to the model.
4. Ask the agent to read the shared window. In the inline request choose
   the window, then confirm. Viewing is the default. To perform actions, both
   the picker and Web must allow them. Use a disposable copy for the first
   write. Keep the PI Coffee tab visible. Changing tasks ends sharing.
5. Stop from the Web badge, use Ctrl+Alt+F9 on Windows, or close the picker.
   Use **解除配对** in Web to revoke the device and `coffee-desktop forget`
   on the computer to remove its local key before re-pairing. Closing Web
   alone does not log you out of the paired device.

## Observation and action choices in 0.3.0

Use Server 1.36. The existing v2 pairing still works. Start a fresh sharing session
after installing the update. No extra model, signed-in service or browser port is required.

- The local picker defaults to a window. Automatic mode tries PrintWindow first
  and falls back to WGC if the client is blank or unavailable. The optional
  external v4 override only applies to automatic mode and stays read-only for pixels.
- Build the optional CoffeeGraphics.dll before starting the source checkout using
  `./build-graphics.ps1` from an x64 Windows PowerShell session with the Windows
  10/11 SDK. The offline Windows bundle includes the built DLL. Without it the
  picker omits WGC and DXGI. Keep the DLL beside the scripts. Never download a
  replacement at runtime.
- DXGI is an explicit opt-in for a test window covering one display. It checks
  visibility, foreground, bounds and overlapping windows on both sides of the
  capture. Other windows and protected content can prevent capture. A display
  timeout can fall back to that specific window via WGC. The device avoids
  retrying duplication for 30 seconds. An unavailable capture grants no click.
- `inspect` accepts `since` from a prior observation of the same scope. Apply
  updated controls by id and removed markers. Replace the page on reset. An
  identical image may be omitted, without a clickable token. Omit since for a
  fresh picture. The change rectangle uses original image pixels prior to
  transport resizing and is a hint only. Use returned image coordinates for click.
- `run` accepts a `when` condition on semantic actions. The named role and
  value must be readable and unique. Only verified plans using unique find
  selectors without coordinate, key or text writes may be remembered by name.
  Recall with a new base and `routine` instead of steps. At most eight names
  live in RAM for ten minutes or until the grant ends. They cannot start a task.
- For game development, enable actions and the additional movement checkbox
  **only in an owned test build**. Normal applications cannot use pulse.
  Compile GamePort.cs into the x64 Windows test build. Create CoffeeGamePort
  with the HWND after creation and route its registered message to Receive in
  the window procedure. Return the provided answer when handled. Read Held
  on the UI thread on every tick, then Publish the real scene id, integer x,
  y and unwrapped yaw. See test/DxHarness.cs for a complete integration.
  Poll Held every tick even when idle. Do not translate it into global keys.
  Test commands expire after 30–750 ms. Use the observed coordinates to specify
  an expected metric and sign, e.g. D, 240 ms, x, +1. Do not infer that an
  unmodified DirectInput or Raw Input game accepts these messages.
- In a dedicated Windows test session compile test/DxHarness.cs and GamePort.cs
  with the 64-bit .NET Framework csc compiler, targeting winexe with System.Drawing
  and System.Windows.Forms references and output DxHarness.exe. Run
  `node test/windows-realtime.mjs rt dx11-flip:normal,dx12:bare wgc` or omit
  the last arguments to exercise all four default cases. Only the explicit
  `rt dx11-flip:full dxgi` fixture requests a display-sized window.
- Remove the sharing grant before switching versions. To roll back use the
  previous installation in its own directory. Keep the same paired device profile.

## Capture and recovery

- The optional reader implements version 1 of the capture interface. Provide
  `source`, `capture(signal)` and optionally `readText(signal)`, `reset()` and
  `close()`. Install it with `desktop.useCapture(reader)` between operations.
  Pass `null` to restore native capture. Switching readers invalidates previous
  frames, views and routines. Only the native driver can issue click coordinates.
- The external helper starts on demand. Stopping a share releases the helper.
  A controls-only task does not start it.
- The Host can ask a paired assistant for the outcome of its last batch after
  a disconnect. The original operation, grant and plan digest must match.
  This query cannot renew access or dispatch input. Uncertain results require
  a fresh inspection. The journal holds at most 4096 entries. After 24 hours both receipt
  queries and same-operation lookups report unknown. Subsequent sweeps reclaim
  completed entries and replace uncertain results with a marker that prevents
  another reservation. Markers still count toward the limit.
  Older v2 assistants still share a window but cannot confirm lost results.

## Scope and limitations

- The picker and the driver are fixed local Windows PowerShell scripts, run
  as your normal desktop user. Managed script restrictions and lock screens
  are respected. No automatically installed background service.
- The assistant reads standard Windows UI Automation controls in one visible,
  non-minimized window. Custom canvases, nested windows and independently
  elevated programs may not expose controls. Some WinForms controls report
  only a generic pane. The companion can then use [Microsoft Active
  Accessibility](https://learn.microsoft.com/en-us/windows/win32/winauto/edit-control)
  for native child controls. Password controls are excluded from semantic
  reads. Custom apps, images and OCR may still contain private text.
  The desktop protocol does not support global
  input, arbitrary scripts, file access, or arbitrary shell commands through
  this connection. A selected app may itself perform sensitive actions;
  choose a safe window and use a test copy. Content in screenshots is visible
  to the authorized conversation. The default only requests the selected window. Explicit fullscreen sharing also permits a display capture under the restrictions below.
- Optional: set `COFFEE_DESKTOP_V4` to the absolute path of the locally
  installed Computer Use Pro v4 `computer-use/server.ts` with Bun and its
  WGC sidecar installed. It supplies observation-only window images or
  text-only OCR on request. It never supplies click coordinates. Unsupported
  images leave semantic controls available when the same window is still valid.
- Desktop calls use at most 12 steps per batch. Prefer stable, unique controls
  over pointer clicks. Wait for a specific application state. A delivered
  input is not proof of success; never blindly repeat an unknown result.
- A view lists up to 60 controls with a byte budget. Use its `nextOffset`
  to continue reading. `set`, `select`, `expand` and `scroll` require local
  readback. After `invoke` or `click`, wait for a state that was absent before
  the input. Without that proof the device will not perform a second input.
  Application-side effects already submitted cannot be undone by Stop.
- Reports omit images unless requested. Control grants expire if the browser
  stops renewing. Device keys and bounded receipt digests stay in the current
  Windows profile. Each batch records a durable reservation and a final
  outcome. A crash in between leaves an unknown effect and prevents replay.
  Stop acknowledges cancellation after the pending call and image transfer
  have exited. If a blocked Windows worker exits, share the window again.
- Run `npm run check` for the device fixture suite. In an interactive
  Windows test session run `node test/windows-smoke.mjs` against a transient
  fixture, not a production document.

### 0.3.1 on-demand assistance

PI Coffee can provision this companion on a paired Windows SSH target. It uses an existing logged-in desktop with a visible stop panel. Ctrl+Alt+F9 ends the session. No logon trigger or background service is installed. An offline or ambiguous desktop requires a normal Windows login. Agent window selection uses a fresh identity for each application. Manual start and the original window picker remain available. The automatic path does not enable game input or monitor capture.

### 0.3.2 scoped assistance

The Host assigns a private profile directory per Host identity and Coffee
account under `LOCALAPPDATA/.coffee-desktop/profiles`. Automatic startup must
match the exact enrolled device ID. Its key, launch status and receipt journal
stay in that profile. The picker still uses the original device.json. A verified
legacy pairing continues to work in place. Keep all profiles intact when
troubleshooting. If the current profile is revoked, unknown or damaged, stop
and ask the operator to verify the registration.

The foreground picker and automatic companion continue to require exclusive
Ctrl+Alt+F9 registration. A busy desktop refuses a second controller. Stopping
an automatic grant can retire its panel after the last pending operation
settles. An explicit view-to-control exchange keeps the same connected window.
