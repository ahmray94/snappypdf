# WinGet Package Manifests (`winget install ahmray94.SnappyPDF`)

After publishing a tagged release (which uploads `SHA256SUMS.txt` automatically to `ahmray94/snappypdf-releases`), generate ready-to-submit `microsoft/winget-pkgs` manifests with:

```powershell
.\packaging\winget\generate-winget-manifests.ps1 -Version 1.2.0
winget validate --manifest ".\out\manifests\a\ahmray94\SnappyPDF\1.2.0"
```

Then submit the generated folder via a Pull Request to [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs) (or via `wingetcreate submit`).
