$ErrorActionPreference='Stop'
$dll=Join-Path $PSScriptRoot 'Nefarius.ViGEm.Client.dll'
if((Get-FileHash $dll).Hash -ne '4458301000b732d115521e99f9936f4edb70d6ceb3036ef158715e0e6b8902e0'){throw 'Unexpected client'}
[void][Reflection.Assembly]::LoadFrom($dll)
$standard=[Reflection.Assembly]::LoadWithPartialName('netstandard')
Add-Type -Path (Join-Path $PSScriptRoot 'Gamepad.cs') -ReferencedAssemblies @($dll,$standard.Location,'System.dll','System.Core.dll','System.Web.Extensions.dll')
[CoffeePads]::Serve()
