param(
  [Parameter(Mandatory = $true)]
  [string]$Version,
  [string]$OutputDir = ".\out"
)

$ErrorActionPreference = "Stop"
$tag = if ($Version.StartsWith("v")) { $Version } else { "v$Version" }
$verNum = $tag.TrimStart("v")

$baseUrl = "https://github.com/ahmray94/snappypdf-releases/releases/download/$tag"
$sumsUrl = "$baseUrl/SHA256SUMS.txt"
$setupFile = "SnappyPDF_${verNum}_x64-setup.exe"
$setupUrl = "$baseUrl/$setupFile"

Write-Host "Fetching $sumsUrl ..."
$sumsText = (Invoke-WebRequest -Uri $sumsUrl -UseBasicParsing).Content
$sha256 = $null
foreach ($line in ($sumsText -split "`r?`n")) {
  if ($line -match "^([0-9a-fA-F]{64})\s+(.+)$" -and $Matches[2].Trim() -eq $setupFile) {
    $sha256 = $Matches[1].ToUpperInvariant()
    break
  }
}

if (-not $sha256) {
  throw "Could not find SHA-256 hash for $setupFile in $sumsUrl"
}

$targetDir = Join-Path $OutputDir "manifests\a\ahmray94\SnappyPDF\$verNum"
New-Item -ItemType Directory -Force -Path $targetDir | Out-Null

$versionYaml = @"
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.version.1.6.0.schema.json

PackageIdentifier: ahmray94.SnappyPDF
PackageVersion: $verNum
DefaultLocale: en-US
ManifestType: version
ManifestVersion: 1.6.0
"@

$installerYaml = @"
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.installer.1.6.0.schema.json

PackageIdentifier: ahmray94.SnappyPDF
PackageVersion: $verNum
InstallerType: nullsoft
Scope: user
UpgradeBehavior: install
FileExtensions:
  - pdf
  - tif
  - tiff
  - docx
  - xlsx
  - csv
  - pptx
Installers:
  - Architecture: x64
    InstallerUrl: $setupUrl
    InstallerSha256: $sha256
ManifestType: installer
ManifestVersion: 1.6.0
"@

$localeYaml = @"
# yaml-language-server: `$schema=https://aka.ms/winget-manifest.defaultLocale.1.6.0.schema.json

PackageIdentifier: ahmray94.SnappyPDF
PackageVersion: $verNum
PackageLocale: en-US
Publisher: ahmray94
PublisherUrl: https://github.com/ahmray94/snappypdf
PublisherSupportUrl: https://github.com/ahmray94/snappypdf/issues
PackageName: SnappyPDF
PackageUrl: https://github.com/ahmray94/snappypdf
License: MIT
LicenseUrl: https://github.com/ahmray94/snappypdf/blob/main/LICENSE
ShortDescription: Fast, free, 100% offline PDF, Fax/TIFF, Word, Excel, PowerPoint, and Image viewer & editor.
Tags:
  - pdf
  - pdf-editor
  - ocr
  - tiff
  - fax
  - office
  - tauri
ReleaseNotesUrl: https://github.com/ahmray94/snappypdf-releases/releases/tag/$tag
ManifestType: defaultLocale
ManifestVersion: 1.6.0
"@

Set-Content -Path (Join-Path $targetDir "ahmray94.SnappyPDF.yaml") -Value $versionYaml -Encoding UTF8
Set-Content -Path (Join-Path $targetDir "ahmray94.SnappyPDF.installer.yaml") -Value $installerYaml -Encoding UTF8
Set-Content -Path (Join-Path $targetDir "ahmray94.SnappyPDF.locale.en-US.yaml") -Value $localeYaml -Encoding UTF8

Write-Host "Generated WinGet manifests in: $targetDir"
Write-Host "Validate locally with: winget validate --manifest `"$targetDir`""
