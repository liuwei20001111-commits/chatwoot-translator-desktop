# Chatwoot Translator Desktop

Windows 10/11 x64 desktop MVP built with Electron.

## Current MVP scope

- Connect to a Chatwoot instance using its base URL and API access token.
- Load conversations and messages from a configurable Chatwoot account ID (defaults to **1**).
- Send outgoing messages.
- Optional two-way translation for displayed messages.
- Translation providers: Google Cloud Translation v2, DeepL API, and LibreTranslate.
- Windows desktop notifications for newly observed incoming messages.
- GitHub Actions workflow to build a Windows NSIS installer.

## Important limitations

- This is an early MVP, not a production-ready client.
- The Chatwoot account ID can now be entered in the connection panel. Multiple saved Chatwoot workspaces/accounts and one-click switching are not implemented yet.
- Message synchronization uses 15-second polling, not a WebSocket push connection.
- Chatwoot connection profiles can be saved locally; tokens are encrypted with Electron safeStorage (Windows uses OS-backed credential protection). Unsaved tokens remain in memory only. Translation-provider API keys are still not persisted.
- Language direction is configured globally, not detected per contact.
- API response shapes and permissions vary by Chatwoot deployment. Validate against your own instance before operational use.
- Do not expose API tokens or translation keys in screenshots or public issue reports.

## Run locally

1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Run `npm start`.

## Build on Windows

`npm run dist`

The installer is written to `release/`.

## GitHub Actions

Push to `main` or run the workflow manually from the Actions tab. The Windows installer is uploaded as a workflow artifact.

## Translation providers

- Google: provide a Google Cloud Translation API key.
- DeepL: provide an API authentication key.
- LibreTranslate: provide the server URL; API key is optional depending on server configuration.

## Security

This MVP uses Electron context isolation and a preload bridge. Use HTTPS for Chatwoot and translation endpoints. Before production use, add stricter URL allowlisting, robust rate-limit handling, automated tests, and a security review of credential lifecycle.
