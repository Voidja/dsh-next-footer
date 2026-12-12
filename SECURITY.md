# Security

This plugin is a small, local-only DSH extension.

- It registers one HTTP route, `/api/dsh-next-footer`, and rejects calls that do not originate from loopback or that lack a valid `sessionId`.
- It never sends messages, runs tools, executes shell commands, or writes session data.
- It reads skill metadata and DSH profile package metadata; it does not upload it.
- The browser client only fills the composer draft; the user still presses send.

If you find a vulnerability, please open a private security advisory on the GitHub repository instead of a public issue. Include the DSH version, the plugin version, and a minimal reproduction.
