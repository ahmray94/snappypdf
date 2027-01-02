; SnappyPDF NSIS installer & uninstaller hooks
; 1. PREINSTALL: Detects and silently replaces older NSIS/MSI installations of
;    SnappyPDF while preserving user settings, preferences, recent files, and
;    saved/unsaved session drafts in %LOCALAPPDATA%\com.snappypdf.app.
; 2. POSTINSTALL: Registers the per-user Windows File Explorer right-click
;    "SnappyPDF" Quick Actions submenu (Combine into One PDF, Combine & Print,
;    Convert to PDF, Compress PDF) supporting multi-file selection.
; 3. POSTUNINSTALL: Cleanly removes the Windows Explorer right-click submenu.

!macro NSIS_HOOK_PREINSTALL
  DetailPrint "Checking for older versions of SnappyPDF..."
  nsExec::ExecToLog `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -Command "$$ErrorActionPreference='SilentlyContinue'; Get-Process snappypdf | Stop-Process -Force; Start-Sleep -Milliseconds 400; $$roots=@('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'); foreach($$r in $$roots){ Get-ItemProperty $$r | Where-Object { $$_.DisplayName -eq 'SnappyPDF' } | ForEach-Object { $$u=[string]$$_.UninstallString; if($$u -match '\{[0-9A-Fa-f-]{36}\}'){ Start-Process msiexec.exe -ArgumentList '/x',$$Matches[0],'/qn','/norestart' -Wait } elseif($$u){ $$exe=($$u -replace [char]34,'').Trim(); if(Test-Path $$exe){ $$dir=Split-Path -Parent $$exe; Start-Process $$exe -ArgumentList '/S',('_?=' + $$dir) -Wait } } } }"`
!macroend

!macro NSIS_HOOK_POSTINSTALL
  DetailPrint "Registering Windows Explorer right-click Quick Actions for SnappyPDF..."
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF" "MUIVerb" "SnappyPDF"
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF" "Icon" "$INSTDIR\snappypdf.exe,0"
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF" "SubCommands" ""
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF" "AppliesTo" ".pdf OR .tif OR .tiff OR .png OR .jpg OR .jpeg OR .webp OR .bmp OR .gif OR .docx OR .dotx OR .docm OR .dotm OR .xlsx OR .xls OR .xlsm OR .xlsb OR .xltx OR .xltm OR .csv OR .pptx OR .ppsx OR .potx OR .pptm OR .ppsm OR .eml OR .msg OR .ics OR .vcf OR .txt OR .md OR .rtf"

  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\01_combine" "MUIVerb" "Combine into One PDF"
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\01_combine" "Icon" "$INSTDIR\snappypdf.exe,0"
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\01_combine" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\01_combine\command" "" '"$INSTDIR\snappypdf.exe" --combine "%1"'

  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\02_combine_print" "MUIVerb" "Combine && Print..."
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\02_combine_print" "Icon" "$INSTDIR\snappypdf.exe,0"
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\02_combine_print" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\02_combine_print\command" "" '"$INSTDIR\snappypdf.exe" --combine-print "%1"'

  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\03_convert_pdf" "MUIVerb" "Convert to PDF"
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\03_convert_pdf" "Icon" "$INSTDIR\snappypdf.exe,0"
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\03_convert_pdf" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\03_convert_pdf\command" "" '"$INSTDIR\snappypdf.exe" --convert-pdf "%1"'

  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\04_compress" "MUIVerb" "Compress PDF..."
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\04_compress" "Icon" "$INSTDIR\snappypdf.exe,0"
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\04_compress" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\SnappyPDF\shell\04_compress\command" "" '"$INSTDIR\snappypdf.exe" --compress-pdf "%1"'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\*\shell\SnappyPDF"
!macroend
