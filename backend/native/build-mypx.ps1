param(
    [string]$SourceRoot = 'C:\ASPACE\pro\VC10',
    [string]$DllDirectory = 'C:\ASPACE\app\PintMuye',
    [string]$VisualStudio = 'C:\Program Files\Microsoft Visual Studio\18\Community',
    [string]$MsvcVersion = '14.51.36231',
    [string]$SdkVersion = '10.0.26100.0',
    [string]$Output = (Join-Path $PSScriptRoot '..\data\mypx-native')
)

$ErrorActionPreference = 'Stop'
$Output = [IO.Path]::GetFullPath($Output)
New-Item -ItemType Directory -Path $Output -Force | Out-Null
$toolchain = Join-Path $VisualStudio "VC\Tools\MSVC\$MsvcVersion"
$tools = Join-Path $toolchain 'bin\Hostx64\x64'
$sdk = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10'
$env:INCLUDE = @(
    "$toolchain\include", "$toolchain\atlmfc\include",
    "$sdk\Include\$SdkVersion\ucrt", "$sdk\Include\$SdkVersion\shared",
    "$sdk\Include\$SdkVersion\um", "$sdk\Include\$SdkVersion\winrt",
    "$SourceRoot\PINT\MuyeCPS\MuyePanel_V7", "$SourceRoot\PINT\headfile",
    "$SourceRoot\PublicTools\headfile", "$SourceRoot\yblib\include"
) -join ';'
$env:LIB = @(
    "$toolchain\lib\x64", "$toolchain\atlmfc\lib\x64",
    "$sdk\Lib\$SdkVersion\ucrt\x64", "$sdk\Lib\$SdkVersion\um\x64"
) -join ';'

$imports = foreach ($name in 'LSDataIO','LSPublic','BaseDef','BaseOp','Entity','ImgBase','CUTPathHHY','OperateView','OUTLINE') {
    $exportList = & "$tools\dumpbin.exe" /nologo /exports (Join-Path $DllDirectory "$name.dll")
    if ($LASTEXITCODE) { throw "Failed to inspect $name.dll." }
    $symbols = foreach ($line in $exportList) {
        if ($line -match '^\s+\d+\s+[\dA-F]+\s+[\dA-F]+\s+(\S+)') { $Matches[1] }
    }
    if (!$symbols) { throw "No import symbols found in $name.dll." }
    $definition = Join-Path $Output "$name.def"
    $library = Join-Path $Output "$name.lib"
    @("LIBRARY $name.dll", 'EXPORTS') + $symbols | Set-Content -LiteralPath $definition -Encoding ascii
    & "$tools\lib.exe" /nologo /machine:x64 "/def:$definition" "/out:$library" | Out-Host
    if ($LASTEXITCODE) { throw "Failed to build import library $name.lib." }
    $library
}

$flags = @('/nologo','/MD','/EHsc','/std:c++17','/source-charset:.936','/D_AFXDLL','/DUNICODE','/D_UNICODE')
$desktopOnly = 'libmysql','zlib','hiredis','yblib','libcurl64','libcrypto','AffineMatrixLib','BSpline','outline','mathtool','Proplist_Base'
$skip = $desktopOnly | ForEach-Object { "/NODEFAULTLIB:$_" }
$jsonLibraries = 'yblibm', 'zlib', 'libcurl64', 'libcrypto' | ForEach-Object {
    Join-Path $SourceRoot "yblib\lib64\$_.lib"
}
& "$tools\cl.exe" @flags (Join-Path $PSScriptRoot 'mypx_export.cpp') "/Fo:$Output\mypx_export.obj" "/Fe:$Output\mypx_export.exe" /link @imports @jsonLibraries @skip
if ($LASTEXITCODE) { throw 'Could not link the native MYPX exporter.' }
