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
- Multiple Chatwoot profiles can be saved, loaded, and deleted from the connection panel. Profile tokens are encrypted with Electron safeStorage on the local device.
- Real-time updates use Chatwoot Action Cable (`/cable`) when the Profile API returns a user PubSub token. If the token is unavailable or the subscription is rejected, the app falls back to 60-second polling. Chatwoot documents this WebSocket feature as experimental, so behavior can vary by server version.
- Chatwoot connection profiles can be saved locally; tokens are encrypted with Electron safeStorage (Windows uses OS-backed credential protection). Unsaved tokens remain in memory only. Google Cloud Translation and DeepL API keys can also be saved separately using Electron safeStorage and removed from the settings panel.
- Incoming translation can use automatic source-language detection with Google Cloud Translation or DeepL. A manual customer-language override can be saved per conversation on this device. LibreTranslate supports automatic source input, but this MVP does not show a detected-language label for that provider.
- Replies can be translated into an editable preview before sending, with separate Send Original and Send Translation actions.
- Inbox supports local contact/conversation search and status filtering (open, pending, resolved). Quick-reply templates can be added or deleted from the composer and are stored in this app's local browser storage. Templates also support JSON import/export. Outgoing messages show send status and provide a manual retry button after a failure; check the Chatwoot conversation before retrying because network failures can leave delivery uncertain.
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


### Translation API key storage
Google Cloud Translation and DeepL API keys can be saved separately using Electron `safeStorage` encryption on the local device. Keys are stored in the app user-data directory in an encrypted file, can be removed from the settings panel, and are not included in exported quick replies or Chatwoot account profiles. LibreTranslate does not require a key in this setting.

Saved workspace selection now switches the active Chatwoot account directly and clears the previous account's selected conversation before reconnecting, preventing old conversation context from being shown under the new account.


### Conversation operations
The conversation header provides status changes (`open`, `pending`, `resolved`) through Chatwoot's `toggle_status` endpoint, plus assignment to either an agent or a team through the account conversation assignments endpoint. The app loads available agents and teams into selectors; choose one assignee type per assignment. Translation preview failures are surfaced as errors and are not silently presented as valid translations; failed preview text is blocked from sending until the user edits it.


### Agent, team and priority management
After connecting to an account, the app loads the available agents from `/api/v1/accounts/{account_id}/agents` and teams from `/api/v1/accounts/{account_id}/teams` and fills the assignment selectors. Choose either an agent or a team for a single assignment request; Chatwoot's assignment API ignores `team_id` when `assignee_id` is also supplied. Conversation priority can be set to urgent, high, medium, low, or cleared through the `toggle_priority` endpoint.


### Conversation history export
- Open a conversation and choose **导出聊天记录** to export the currently loaded messages as UTF-8 CSV.
- The export includes conversation/message IDs, timestamp, direction, sender, and message content.
- The inbox displays conversation priority and the assigned agent or team when Chatwoot provides those fields.


## Embedded Chatwoot browser login (experimental)

The connection panel includes a **网页登录（无需 API Token）** option. It opens Chatwoot in an Electron embedded Chromium view using a persistent local session partition, so users can sign in directly on the Chatwoot page. The app does not ask for or store the Chatwoot password.

- HTTPS URLs only.
- Browser session data stays in the local Electron profile.
- The page inspector can capture visible page text and candidate message DOM nodes locally for compatibility work.
- This experimental mode currently provides embedded login and page inspection; it does **not yet** provide automatic message synchronization, translation injection, or sending without the Chatwoot API.
- API mode remains available and unchanged.
