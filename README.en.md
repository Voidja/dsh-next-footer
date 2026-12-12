# dsh-next-footer

A small **DeepSeek Harness (DSH)** plugin that adds one quiet line under every finished assistant reply:

> next step: `[grill-me] /grill-me my requirements`

Click it and the text is placed in the composer. **It never sends for you.** No auto-submit, no hidden model calls, no background writes.

[中文说明](README.md)

[GitHub repository](https://github.com/Voidja/dsh-next-footer) · [v0.1.3 release](https://github.com/Voidja/dsh-next-footer/releases/tag/v0.1.3)

## What it does

- Renders in DSH's `conversation.chat.turnTail` slot, so it appears after the final answer of a turn, not after every streaming chunk.
- Uses a local, rule-first suggestion engine. When a reliable next action exists, it becomes a **ready-to-send** command, for example:
  - `[grill-me] /grill-me my requirements`
  - `[comfyui_workflow] Use comfyui_workflow for K2 text-to-image: <my scene>`
  - `[comfyui_workflow] Use comfyui_workflow for H3 image-to-video: <my scene>`
  - `/lieflat-less-ai-tone clean up this copy`
- Scans the **viewer's own** installed skills and DSH profile plugins, so new capabilities appear without editing this package.
- If the session model is available, an optional model pass can compress a long "next step" into one short line. Failure or timeout falls back to rules.
- Hides itself when the answer is only a status report, a plain completion, or a clarification with no grounded follow-up.

## Requirements

- DSH `>=0.2.2-rc.1 <0.3.0-0`, Web client.
- Node.js `>=22.19` for development.
- No ComfyUI, model, API key, or extra service is required by the plugin itself.

## Install (recommended: local package)

1. Build or download `dsh-next-footer-0.1.3.tgz` (the [v0.1.3 release](https://github.com/Voidja/dsh-next-footer/releases/tag/v0.1.3) has it).
2. In DSH, open **Plugin Manager → install from local package/file** and select the tgz.
3. Enable the `next-footer` entry and refresh the page.
4. If the UI does not offer a local-file install, use the manual path below.

Manual path:

```powershell
# from the DSH profile directory
npm install --omit=peer /path/to/dsh-next-footer-0.1.3.tgz
```

Then add this to the profile's `cordis.patch.yml`:

```yaml
insert:
  - id: next-footer
    name: dsh-next-footer
```

Reload the host and refresh the page. To uninstall, remove the package from `node_modules` and remove the `next-footer` entry from the patch.

## How it works

```text
assistant turn ends
        │
        ├─ turnTail slot (browser) ── POST /api/dsh-next-footer
        │                              (sessionId, turn, final answer text)
        │
        ├─ host: read the real turn from the session
        ├─ rules: concrete next step? command? installed skill?
        ├─ optional: current session model compresses the line
        └─ response: { text, tool, label, command, source }
                                  │
                                  └─ click → composer.setDraft(command)
```

The host route accepts **loopback only** (`127.0.0.1` / `::1`) and rejects missing sessions. The plugin does not write session logs, business data, or cache files.

## Development

```bash
npm test
npm run check
npm pack
```

The test suite covers rule extraction, question/completion filtering, runtime-context injection as a user role, tool recommendation, host route validation, and the client registration smoke test.

## Known limitations

- DSH slot and composer APIs are still evolving. A future DSH major/minor may require a small adapter change.
- Suggestions are intentionally conservative: a silent footer is better than a wrong command.
- The plugin reads skills from the DSH registry and plugins from the active profile's `node_modules`; if a host changes those layouts, scanning needs an update.
- Model-assisted compression is optional and bounded by an 8 second timeout.

## Security

- No auto-send, no auto-run, no shell execution, no file writes from the browser.
- The only host route is loopback-only and validates the requested session.
- The plugin reads package metadata and skill files; it never uploads them.

## License

MIT. See [LICENSE](LICENSE).
