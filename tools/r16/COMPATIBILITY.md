# Computer Use protocol 1

Install the Provider tarball in a Node 22.19+ project. Run the bundled examples/standalone.mjs to observe a synthetic byte stream. This example never opens an SSH session. Replace its channel with the authenticated standard streams of the selected target. The host checks current(context) against the same grant, task generation and connection revision. Aborting its signal revokes the session. The channel belongs to this binding only.

The public factory is createComputerUse. Map your tool registry to describe(), then call open(binding) once. The model sees status(), inspect(args), run(args) only. Supply the operation identifier as a separate trusted argument to run. Never put credentials, grant identifiers or host connection objects in model arguments. Keep result.status separate from the top-level transport status. A delivered action is not a verified effect. The samples in examples/replies.json contain synthetic device replies, not live evidence.

V2 owns its desktop-runner registration, createDesktopProvider and createReports adapters, approval, account, engine, SSHME, testing, web, dependency locks and artifact pins. Map the existing receipt purpose to target.domain for continuity, and preserve the original scope, task, generation and revision. Bind optional authority per session. Other consumers may omit domain. Provider never resolves a default host or loads PI Coffee.

## Program and document authority

A control session can observe and edit existing windows without launching programs. For a grant that permits startup set extensions.allowLaunch to true. An optional extensions.documentExecutable specifies the trusted Windows executable for document activation. Scope these settings to the authorized consumer. Do not pass testing-only settings to personal assistance. To attach a document, supply extensions.saveTarget(context, operationId), returning {path, expectedText?, sha256?} from trusted application state. The ID can be absent when observing the current target. Return undefined when no document is authorized.

A missing app may offer a temporary windowId. Inspect that ID with requestControl to get launchRef. Only the matching base and one {op:'launch',ref:launchRef} step are accepted. Observe the new window before editing. The host-only session.reopen(originalSaveId) uses the same launch permission and requires the device's save and close proofs. It cannot supply another path or arbitrary arguments.
