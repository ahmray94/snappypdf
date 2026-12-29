use serde::{Deserialize, Serialize};
#[cfg(windows)]
use std::fs;
#[cfg(windows)]
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WiaScannerInfo {
    pub id: String,
    pub name: String,
    pub manufacturer: String,
}

#[cfg(windows)]
struct TempDirGuard(PathBuf);

#[cfg(windows)]
impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(windows)]
fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i];
        let b1 = if i + 1 < input.len() { input[i + 1] } else { 0 };
        let b2 = if i + 2 < input.len() { input[i + 2] } else { 0 };
        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if i + 1 < input.len() {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            out.push('=');
        }
        if i + 2 < input.len() {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        i += 3;
    }
    out
}

#[cfg(windows)]
fn run_hidden_powershell(script: &str, envs: &[(&str, &str)]) -> Result<String, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let mut cmd = std::process::Command::new("powershell.exe");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        script,
    ])
    .creation_flags(CREATE_NO_WINDOW);
    for (k, v) in envs {
        cmd.env(k, v);
    }
    let output = cmd
        .output()
        .map_err(|e| format!("Could not launch Windows WIA host: {}", e))?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        return Err(if !stderr.is_empty() {
            stderr
        } else if !stdout.is_empty() {
            stdout
        } else {
            "Windows scanner command failed.".to_string()
        });
    }
    Ok(stdout)
}

#[tauri::command]
pub async fn list_wia_scanners() -> Result<Vec<WiaScannerInfo>, String> {
    #[cfg(not(windows))]
    {
        return Err("Direct Windows WIA scanning requires Windows 10/11.".to_string());
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(|| {
            let script = r#"
$ErrorActionPreference = 'Stop'
$dm = New-Object -ComObject WIA.DeviceManager
$list = @()
foreach ($info in $dm.DeviceInfos) {
  if ($info.Type -eq 1) {
    $name = 'Scanner'
    $mfg = ''
    try { $name = [string]$info.Properties.Item('Name').Value } catch {}
    try { $mfg = [string]$info.Properties.Item('Manufacturer').Value } catch {}
    $list += [PSCustomObject]@{ id = [string]$info.DeviceID; name = $name; manufacturer = $mfg }
  }
}
if ($list.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject @($list) -Compress }
"#;
            let out = run_hidden_powershell(script, &[])?;
            if out.is_empty() || out == "[]" {
                return Ok(Vec::new());
            }
            let parsed: Vec<WiaScannerInfo> = serde_json::from_str(&out)
                .map_err(|e| format!("Could not parse scanner list: {}", e))?;
            Ok(parsed)
        })
        .await
        .map_err(|e| format!("Scanner listing task failed: {}", e))?
    }
}

#[tauri::command]
pub async fn scan_wia_pages(
    device_id: Option<String>,
    dpi: u32,
    color_mode: String,
    source: String,
    use_dialog: bool,
) -> Result<Vec<String>, String> {
    #[cfg(not(windows))]
    {
        let _ = (device_id, dpi, color_mode, source, use_dialog);
        return Err("Direct Windows WIA scanning requires Windows 10/11.".to_string());
    }
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || {
            let clamped_dpi = dpi.clamp(75, 600);
            let intent = match color_mode.to_lowercase().as_str() {
                "bw" | "text" => "4",
                "gray" | "grayscale" => "2",
                _ => "1",
            };
            let src_mode = if source.to_lowercase() == "feeder" {
                "feeder"
            } else {
                "flatbed"
            };
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let temp_dir = std::env::temp_dir().join(format!(
                "snappypdf_scan_{}_{}",
                std::process::id(),
                stamp
            ));
            fs::create_dir_all(&temp_dir)
                .map_err(|e| format!("Could not create temp scan directory: {}", e))?;
            let _temp_guard = TempDirGuard(temp_dir.clone());

            let script = r#"
$ErrorActionPreference = 'Stop'
$wiaPng = '{B96B3CAF-0728-11D3-9D7B-0000F81EF32E}'
$outDir = $env:SNAPPY_WIA_OUTDIR
$devId = $env:SNAPPY_WIA_DEVICE_ID
$dpi = [int]$env:SNAPPY_WIA_DPI
$intent = [int]$env:SNAPPY_WIA_INTENT
$src = $env:SNAPPY_WIA_SOURCE
$useDlg = $env:SNAPPY_WIA_DIALOG -eq '1'

function Save-AsPng($img, $path) {
  try {
    if ($img.FormatID -ne $wiaPng) {
      $ip = New-Object -ComObject WIA.ImageProcess
      $ip.Filters.Add($ip.FilterInfos.Item('Convert').FilterID)
      $ip.Filters.Item(1).Properties.Item('FormatID').Value = $wiaPng
      $img = $ip.Apply($img)
    }
  } catch {}
  $img.SaveFile($path)
}

function Set-PropSafe($props, $id, $val) {
  try { $props.Item($id).Value = $val } catch {}
}

if ($useDlg) {
  $dlg = New-Object -ComObject WIA.CommonDialog
  $img = $dlg.ShowAcquireImage(1, $intent, 65536, $wiaPng, $false, $true, $false)
  if ($null -ne $img) {
    Save-AsPng $img (Join-Path $outDir 'page_001.png')
  }
  exit 0
}

$dm = New-Object -ComObject WIA.DeviceManager
$targetInfo = $null
foreach ($info in $dm.DeviceInfos) {
  if ($info.Type -eq 1) {
    if ([string]::IsNullOrEmpty($devId) -or $info.DeviceID -eq $devId) {
      $targetInfo = $info
      break
    }
  }
}
if ($null -eq $targetInfo) {
  throw 'No Windows WIA scanner was found. Make sure your scanner is powered on and connected.'
}

$dev = $targetInfo.Connect()
if ($src -eq 'feeder') {
  Set-PropSafe $dev.Properties 3088 1
} else {
  Set-PropSafe $dev.Properties 3088 2
}

$item = $dev.Items.Item(1)
Set-PropSafe $item.Properties 6146 $intent
Set-PropSafe $item.Properties 6147 $dpi
Set-PropSafe $item.Properties 6148 $dpi

$maxPages = if ($src -eq 'feeder') { 100 } else { 1 }
for ($i = 1; $i -le $maxPages; $i++) {
  try {
    $img = $item.Transfer($wiaPng)
    if ($null -eq $img) { break }
    $fileName = ('page_{0:D3}.png' -f $i)
    Save-AsPng $img (Join-Path $outDir $fileName)
  } catch {
    if ($i -gt 1) { break }
    throw
  }
}
"#;

            let dpi_str = clamped_dpi.to_string();
            let dev_str = device_id.unwrap_or_default();
            let dlg_str = if use_dialog { "1" } else { "0" };
            let out_str = temp_dir.to_string_lossy().to_string();

            let res = run_hidden_powershell(
                script,
                &[
                    ("SNAPPY_WIA_OUTDIR", &out_str),
                    ("SNAPPY_WIA_DEVICE_ID", &dev_str),
                    ("SNAPPY_WIA_DPI", &dpi_str),
                    ("SNAPPY_WIA_INTENT", intent),
                    ("SNAPPY_WIA_SOURCE", src_mode),
                    ("SNAPPY_WIA_DIALOG", dlg_str),
                ],
            );

            let mut png_paths: Vec<PathBuf> = Vec::new();
            if let Ok(entries) = fs::read_dir(&temp_dir) {
                for entry in entries.flatten() {
                    if entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
                        png_paths.push(entry.path());
                    }
                }
            }
            png_paths.sort();

            let mut data_urls: Vec<String> = Vec::with_capacity(png_paths.len());
            for p in &png_paths {
                if let Ok(bytes) = fs::read(p) {
                    if !bytes.is_empty() {
                        data_urls.push(format!("data:image/png;base64,{}", encode_base64(&bytes)));
                    }
                }
            }

            if let Err(err) = res {
                if data_urls.is_empty() {
                    return Err(err);
                }
            }

            Ok(data_urls)
        })
        .await
        .map_err(|e| format!("Scanner task failed: {}", e))?
    }
}
