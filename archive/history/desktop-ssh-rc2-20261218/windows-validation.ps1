# Run only on the Windows validation computer, with synthetic providers and no user profile.
# Server checkout has npm ci dependencies. Handoff source has npm ci and a completed build.
param(
 [string]$ServerRoot=(Join-Path (Get-Location).Path 'server'),
 [string]$HandoffRoot=(Join-Path (Get-Location).Path 'handoff'),
 [string]$Assets=(Join-Path (Get-Location).Path 'verified-assets')
)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
if([Environment]::OSVersion.Platform -ne 'Win32NT'){throw 'Windows only'}
$ServerRoot=(Resolve-Path -LiteralPath $ServerRoot).Path
$HandoffRoot=(Resolve-Path -LiteralPath $HandoffRoot).Path
$Assets=(Resolve-Path -LiteralPath $Assets).Path
if(!(Test-Path -LiteralPath (Join-Path $ServerRoot 'node_modules\vitest\vitest.mjs'))){throw 'Missing Server development dependencies'}
if(!(Test-Path -LiteralPath (Join-Path $Assets 'node-22.23.2.exe'))){throw 'Offline component directory required'}
$case='validation-'+[guid]::NewGuid().ToString('N').Substring(0,10)
$base=Join-Path $ServerRoot $case
$package=Join-Path $base 'node_modules\context-handoff'
[void](New-Item $package -ItemType Directory -Force)
Write-Output "directory=$case"
$env:PI_COFFEE_TEST_TIMEOUT_MS='20000'
$env:PI_OFFLINE='1'
$env:COFFEE_ACCEPTANCE_OFFLINE_ROOT=$Assets
$env:CI='1'
$env:NO_COLOR='1'
$env:PI_COFFEE_MISHU='off'
$env:GIT_TERMINAL_PROMPT='0'
$env:GIT_CONFIG_NOSYSTEM='1'
$env:GIT_CONFIG_GLOBAL='NUL'
$tools=Join-Path (Split-Path $ServerRoot -Parent) 'portable'
if(Test-Path "$tools\cmd\git.exe"){
 $env:PATH="$tools\cmd;$tools\ucrt64\bin;$tools\usr\bin;"+$env:PATH
 $env:OPENSSL_CONF="$tools\ucrt64\etc\ssl\openssl.cnf"
 if(!(Test-Path $env:OPENSSL_CONF)){$env:OPENSSL_CONF="$tools\etc\ssl\openssl.cnf"}
}
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Push-Location $HandoffRoot
try{
 $ErrorActionPreference='Continue'
 npm.cmd pack --ignore-scripts --silent --pack-destination "$base"
 if($LASTEXITCODE){throw 'Handoff pack failed'}
 $ErrorActionPreference='Stop'
 Set-Location $ServerRoot
 Get-Item -LiteralPath 'src','test','public','scripts','packages','vitest.config.ts','package.json','tsconfig.json'|
  ForEach-Object{Copy-Item -LiteralPath $_.FullName -Destination $base -Recurse}
 Set-Location $base
 $archive=Get-Item 'context-handoff-0.2.0-experimental.9.tgz'
 Write-Output "packageSha256=$((Get-FileHash -LiteralPath $archive.FullName).Hash)"
 & "$env:SystemRoot\System32\tar.exe" -xzf $archive.FullName --strip-components 1 -C $package
 if($LASTEXITCODE){throw 'package unpack failed'}
 $path=Join-Path $base 'test\pi-package-integration.test.ts'
 $original=[IO.File]::ReadAllText($path)
 $oldVersion='0.2.0-experimental.8'
 $oldWait='frame.type === "history"), { timeout: 5000'
 if(!$original.Contains($oldVersion) -or !$original.Contains($oldWait)){throw 'Server fixture did not match the reviewed version'}
 # Only the validation copy uses a different installed version and the same 15s
 # cold-open deadline for both opens. History content assertions stay intact.
 $probe=$original.Replace($oldVersion,'0.2.0-experimental.9').Replace($oldWait,'frame.type === "history"), { timeout: 15000')
 [IO.File]::WriteAllText($path,$probe,[Text.UTF8Encoding]::new($false))
 $ErrorActionPreference='Continue'
 $cli=Join-Path $ServerRoot 'node_modules\vitest\vitest.mjs'
 $cases=@(
  'test/coffee-catalog.test.ts'
  'test/desktop-admission.test.ts'
  'test/desktop-baseline.test.ts'
  'test/desktop-candidate.test.ts'
  'test/desktop-components.test.ts'
  'test/desktop-delivery.test.ts'
  'test/desktop-diagnostics.test.ts'
  'test/desktop-hcu.test.ts'
  'test/desktop-offline-assets.test.ts'
  'test/desktop-pi-continuity.test.ts'
  'test/desktop-realtime.test.ts'
  'test/desktop-receipt-fence.test.ts'
  'test/desktop-route.test.ts'
  'test/desktop-runner-history.test.ts'
  'test/desktop-runner-http.test.ts'
  'test/desktop-runner-ui.test.ts'
  'test/desktop-score.test.ts'
  'test/desktop-ssh-windows.test.ts'
  'test/desktop-ssh.test.ts'
  'test/desktop-switch.test.ts'
  'test/desktop-verdict.test.ts'
  'test/pi-package-integration.test.ts'
  'test/tool-registry-rollout.test.ts'
 )
 if($cases.Count -ne 23){throw 'Incomplete test plan'}
 $raw=Join-Path $base 'windows-results.log'
 & node $cli run --maxWorkers=1 --reporter=verbose @cases *> $raw
 $result=$LASTEXITCODE
 Write-Output "validation=$result"
 Get-Content $raw |Select-String '^(\s*(FAIL|Error:|AssertionError:|Test Files |Tests |Duration |Windows preflight))'|
  Select-Object -Last 30 |ForEach-Object{$_.Line.Substring(0,[math]::Min(160,$_.Line.Length))}
 if($result){throw 'Unsuccessful validation. Keep the log with this run.'}
}finally{Pop-Location}
