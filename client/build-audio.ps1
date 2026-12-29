$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /platform:x64 /out:ProcessAudio.exe ProcessAudio.cs
    if ($LASTEXITCODE) { throw 'Windows audio helper build failed' }
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /platform:x64 /reference:System.IO.Compression.dll /reference:System.IO.Compression.FileSystem.dll /reference:System.Windows.Forms.dll /out:Update.exe Update.cs
    if ($LASTEXITCODE) { throw 'Updater build failed' }
} finally {
    Pop-Location
}
