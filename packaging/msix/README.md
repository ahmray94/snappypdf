# Microsoft Store MSIX Packaging (Free Windows Code Signing)

Publishing SnappyPDF on the **Microsoft Store** gives users **zero Windows SmartScreen warnings** and automatic updates — completely free:

1. Create a free **$0 Individual Developer Account** at https://storedeveloper.microsoft.com and reserve the app name **SnappyPDF**.
2. In **Partner Center → Product Identity**, copy:
   - `Package/Identity/Name`
   - `Package/Identity/Publisher` (e.g. `CN=...`)
   - `Package/Properties/PublisherDisplayName`
3. In GitHub (`ahmray94/snappypdf`) → **Actions** → **Build Microsoft Store MSIX Package** → **Run workflow**, paste those three values, and download the generated `SnappyPDF_<version>_x64.msix` artifact.
4. Upload the `.msix` in Microsoft Partner Center. Microsoft certifies and **signs the MSIX package automatically for free**.
