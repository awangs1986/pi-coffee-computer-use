$ErrorActionPreference='Stop'
$dll=(Resolve-Path .\Nefarius.ViGEm.Client.dll).Path
[void][Reflection.Assembly]::LoadFrom($dll)
$standard=[Reflection.Assembly]::LoadWithPartialName('netstandard')
Add-Type -Path @('.\Gamepad.cs','.\test\PadReader.cs') -ReferencedAssemblies @($dll,$standard.Location,'System.dll','System.Core.dll','System.Web.Extensions.dll')
[PadReader]::Check()
