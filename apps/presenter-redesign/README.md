# Anthem Presenter Redesign

An isolated UI redesign prototype for the presenter booth workflow. It keeps the current presenter intact and uses sample data only.

## Run locally

From the repository root in PowerShell:

```powershell
npm --prefix apps/presenter-redesign run dev
```

Keep the terminal running and open `http://127.0.0.1:5175/` on the same PC.

## Prototype interactions

- Switch between **Flow** and **Item** views.
- Switch between **Slides** and **Lyrics**.
- Select a service item or slide; the sample audience preview follows the selection.
- Try the sample **Go live**, **Black**, and **Clear** controls.
- Use the service search and the next-item controls.

The prototype does not connect to Anthem's server, Electron windows, projectors, stage devices, audio, or persisted services. The live indicator is explicitly marked as a demo.

See [`docs/ANTHEM_STATUS_AND_COMPETITIVE_GAPS.md`](../../docs/ANTHEM_STATUS_AND_COMPETITIVE_GAPS.md) for the current project snapshot and redesign rationale.
