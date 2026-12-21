$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /platform:x64 /out:ProcessAudio.exe ProcessAudio.cs
    if ($LASTEXITCODE) { throw 'Windows audio helper build failed' }
} finally {
    Pop-Location
}
