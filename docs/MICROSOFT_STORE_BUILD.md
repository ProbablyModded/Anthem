# Microsoft Store package builds

The Windows Store package targets are configured in each app's `electron-builder.store.cjs`. The regular `package:presenter` and `package:server` scripts remain the NSIS installer paths. Store package builds use electron-builder's AppX target and require a Windows build machine. Each Store package command first generates the required tile PNGs from both app icons using `scripts/generate-appx-assets.ps1`.

Partner Center assigns the package identity values only after the two product names are reserved. Set those values in the PowerShell session before building; they are not committed to the repository:

```powershell
$env:ANTHEM_PRESENTER_IDENTITY_NAME = "<Presenter Package/Identity/Name>"
$env:ANTHEM_SERVER_IDENTITY_NAME = "<Server Package/Identity/Name>"
$env:ANTHEM_STORE_PUBLISHER = "<Package/Identity/Publisher, including CN=>"
$env:ANTHEM_STORE_PUBLISHER_DISPLAY_NAME = "<PublisherDisplayName>"

npm run package:store:presenter
npm run package:store:server
```

Each command fails before packaging if a required identity value is missing. The generated tile images are placed in each app's `build/appx/` folder and the AppX packages are written to the app's existing `release/` directory. Anthem Server's Store package adds the Windows startup task extension. Store packages should be unsigned for Partner Center upload; clear any test-signing environment variables before creating an upload build. See [MICROSOFT_STORE_SUBMISSION.md](MICROSOFT_STORE_SUBMISSION.md) for the reservation, certification, and listing checklist.
