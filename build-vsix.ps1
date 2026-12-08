# 离线构建 VSIX（不需要网络）
$ErrorActionPreference = 'Stop'

$root = $PSScriptRoot
$pkgPath = Join-Path $root 'package.json'
$pkg = [System.IO.File]::ReadAllText($pkgPath, [System.Text.Encoding]::UTF8) | ConvertFrom-Json

$id = $pkg.name
$version = $pkg.version
$publisher = $pkg.publisher
$displayName = [System.Security.SecurityElement]::Escape([string]$pkg.displayName)
$description = [System.Security.SecurityElement]::Escape([string]$pkg.description)
$engine = [System.Security.SecurityElement]::Escape([string]$pkg.engines.vscode)

$build = Join-Path $root 'build'
if (Test-Path $build) {
    Remove-Item $build -Recurse -Force
}
$extDir = Join-Path $build 'extension'
New-Item -ItemType Directory -Force $extDir | Out-Null

foreach ($file in 'package.json', 'extension.js', 'patch.js', 'README.md') {
    Copy-Item (Join-Path $root $file) (Join-Path $extDir $file) -Force
}

$contentTypes = @'
<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json" />
  <Default Extension=".js" ContentType="application/javascript" />
  <Default Extension=".md" ContentType="text/markdown" />
  <Default Extension=".vsixmanifest" ContentType="text/xml" />
</Types>
'@
[System.IO.File]::WriteAllText((Join-Path $build '[Content_Types].xml'), $contentTypes, (New-Object System.Text.UTF8Encoding($false)))

$manifest = @"
<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="$id" Version="$version" Publisher="$publisher" />
    <DisplayName>$displayName</DisplayName>
    <Description xml:space="preserve">$description</Description>
    <Tags>editor group,split,left,patch</Tags>
    <Categories>Other</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="$engine" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui" />
      <Property Id="Microsoft.VisualStudio.Code.LocalizedLanguages" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.EnabledApiProposals" Value="" />
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
  </Assets>
</PackageManifest>
"@
[System.IO.File]::WriteAllText((Join-Path $build 'extension.vsixmanifest'), $manifest, (New-Object System.Text.UTF8Encoding($false)))

$vsix = Join-Path $root ("{0}-{1}.vsix" -f $id, $version)
if (Test-Path $vsix) {
    Remove-Item $vsix -Force
}
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

# 手动写 ZIP 条目，确保分隔符是 '/'（VSIX/OPC 规范要求）
$zipStream = [System.IO.File]::Open($vsix, [System.IO.FileMode]::Create)
$archive = [System.IO.Compression.ZipArchive]::new($zipStream, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    $files = Get-ChildItem $build -Recurse -File
    foreach ($file in $files) {
        $relative = $file.FullName.Substring($build.Length + 1).Replace('\', '/')
        $entry = $archive.CreateEntry($relative)
        $entryStream = $entry.Open()
        $fileStream = [System.IO.File]::OpenRead($file.FullName)
        try {
            $fileStream.CopyTo($entryStream)
        } finally {
            $fileStream.Dispose()
            $entryStream.Dispose()
        }
    }
} finally {
    $archive.Dispose()
    $zipStream.Dispose()
}

Write-Output "VSIX created: $vsix"
