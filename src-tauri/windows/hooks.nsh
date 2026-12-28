; SnappyPDF NSIS upgrade hook
; Automatically detects and silently removes any older NSIS or MSI installation
; of SnappyPDF before installing the new version, while preserving all user
; settings, preferences, recent files, and saved/unsaved session drafts stored
; in %LOCALAPPDATA%\com.snappypdf.app.

!macro NSIS_HOOK_PREINSTALL
  DetailPrint "Checking for older versions of SnappyPDF..."
  nsExec::ExecToLog `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -Command "$$ErrorActionPreference='SilentlyContinue'; Get-Process snappypdf | Stop-Process -Force; Start-Sleep -Milliseconds 400; $$roots=@('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'); foreach($$r in $$roots){ Get-ItemProperty $$r | Where-Object { $$_.DisplayName -eq 'SnappyPDF' } | ForEach-Object { $$u=[string]$$_.UninstallString; if($$u -match '\{[0-9A-Fa-f-]{36}\}'){ Start-Process msiexec.exe -ArgumentList '/x',$$Matches[0],'/qn','/norestart' -Wait } elseif($$u){ $$exe=($$u -replace [char]34,'').Trim(); if(Test-Path $$exe){ $$dir=Split-Path -Parent $$exe; Start-Process $$exe -ArgumentList '/S',('_?=' + $$dir) -Wait } } } }"`
!macroend
