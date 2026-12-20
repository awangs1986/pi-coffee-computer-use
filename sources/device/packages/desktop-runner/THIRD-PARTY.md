# Desktop Runner adaptations

The Windows frame sampler and drift baseline in VisualGuard.cs adapt Freefall
FrameGate.swift from https://github.com/walidboulanouar/freefall/blob/49a36d7b450b8f146618f6f240d7ba27dfef876b/app/Sources/FreefallClient/FrameGate.swift .
The named routine filter adapts the semantic-only approach of Freefall's
src/freefall/tasks/routines.py at the same commit. This port uses the Coffee
lease, limits, selector checks and local dispatch policy.

MIT License

Copyright (c) 2026 Freefall contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.


The DXGI capture path in Graphics.cs adapts the monitor selection, frame
acquisition and pitched readback in https://github.com/trycua/cua/blob/65c84a97cd518173aab66e9f4b4189cd1a353f92/libs/cua-driver/rust/crates/platform-windows/src/dxgi_duplication.rs
and the coverage guard in capture.rs. It uses a stricter exact single-monitor
test, explicit consent and no desktop crop fallback.
Copyright (c) 2026 Cua AI, Inc.

MIT License

Copyright (c) 2025 Cua AI, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Optional Oh My Pi desktop runtime

The Windows x64 worker calls @oh-my-pi/pi-natives 19.7.1 through Bun 1.4.4. It uses the published desktop interface reviewed at https://github.com/can1357/oh-my-pi/tree/745aa29ba5db65fc6d744c539f344581a7f47d78 . Immutable npm sources, SHA-512 integrity and per-file SHA-256 are in omp-pin.mjs. Keep the packages’ LICENSE and THIRD-PARTY-NOTICES.txt with the external runtime. No CLI or model is installed.

MIT License

Copyright (c) 2025 Mario Zechner
Copyright (c) 2025-2026 Can Bölük
Copyright (c) 2026 Stencil Labs, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Optional Microsoft Hybrid Computer Use 1.0.1 Windows provider

The single-window console entry replaces Program.cs in the pinned native provider
from https://github.com/microsoft/Hybrid-Computer-Use/commit/3dce91a97018837ea4bf5522924e6851ec2cb4a0 .
The original provider performs target validation and UI Automation actions.
The build and dependency notices accompany the separately delivered runtime.

MIT License

Copyright (c) 2026 Hybrid Computer Use authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
# Third-Party Notices

| Component | Files | License text |
|---|---|---|
| macOS provider portions | `computer-use/native/macos/` | `licenses/MIT-open-codex-computer-use.txt` |
| macOS SkyLight bridge | `computer-use/native/macos/Sources/ComputerUseProviderKit/SkyLightSPI.swift`, `SkyClickSimulation.swift` | `licenses/MIT-cua-yabai.txt` |
| OSWorld-V2 modified files | `osworld-overlay/desktop_env/` (except `cache.py`, `cdp.py`), `hcu/osworld/task_loader.py` | `licenses/Apache-2.0.txt` |
| `StableIndexer` portions | `computer-use/native/linux/provider/ax_records.py` | `licenses/Apache-2.0.txt`, `licenses/Playwright-NOTICE.txt` |
| Go x/text | `computer-use/vendor/golang.org/x/text` | `LICENSE` and `PATENTS` in that directory |
| santhosh-tekuri/jsonschema v6.0.3 | `computer-use/vendor/github.com/santhosh-tekuri/jsonschema/v6` | `LICENSE` in that directory; `licenses/Apache-2.0.txt` |
| Windows NuGet packages (FlaUI, System.Drawing.Common) | restored at build time | packaged by `build.ps1` |
