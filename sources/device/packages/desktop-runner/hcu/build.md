# Microsoft fallback build

Use the Microsoft Hybrid Computer Use 1.0.1 source at 3dce91a97018837ea4bf5522924e6851ec2cb4a0.
The GitHub source tarball SHA-256 is b71969bb10a84f522eaafacc027e112a2205cc0f8d8cbe16cd8063981e07f690.
In an isolated clean extraction replace computer-use/native/windows/ComputerUse.Windows.Runtime/Program.cs with Coffee.cs.
This removes the general provider protocol. Only process-bound AX scans, selection and Invoke are accepted.
From the source root run the following with .NET SDK 8.0.428 and LLVM 18.

```sh
dotnet publish computer-use/native/windows/ComputerUse.Windows.Runtime -r win-x64 -c Release --self-contained true -p:RuntimeIdentifiers=win-x64 -o "$PWD/coffee-provider"
python3 computer-use/native/windows/input-ack/build.py --architecture amd64 --output "$PWD/coffee-provider/computer-use-input-ack.dll"
sha256sum coffee-provider/*
```

The bundle uses Windows x64, .NET 8, FlaUI 5.0.0. Ship license and runtime notices alongside any published binary, following upstream build.ps1. Verify and pin the actual output of each build. A rebuild may have different hashes. Mixed physical input and whole-screen operations are unavailable even when the receiver DLL is present.
