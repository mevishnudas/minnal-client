# Minnal Client

*Minnal* (മിന്നൽ) means "lightning" in Malayalam. Minnal Client is a fast, free REST API client that lives inside VS Code.

- **Free, no limits.** No paid tiers, no caps on requests, collections or environments.
- **Fully local.** No account, no telemetry, no backend. The only network calls are the requests you send.
- **Light.** Plain TypeScript and plain JavaScript webviews, no framework, no bundler.

![Minnal Client](screenshots/screenshot01.png)

## Features

- **Requests:** all common methods, query params, headers, auth (Basic, Bearer, API Key), and bodies: JSON, XML, text, form-urlencoded, multipart form (with file uploads) and binary.
- **Helpers:** autocomplete for header names and values, JSON formatting, syntax colours for JSON and `{{variables}}`.
- **Response:** status, size, a live timer, pretty JSON, headers, cookies, image preview, copy.
- **Tests:** assertions on status, time, headers, body and JSON values, with a results tab.
- **Collections:** nested folders to any depth, rename, delete, search, and drag and drop from anywhere to anywhere.
- **One environment per collection:** `{{variables}}` plus dynamic `{{$guid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}`, `{{$randomInt}}`. Right-click a collection and choose **Environment…** to edit them.
- **Activity:** a history of recent requests that are not saved in a collection. Saving a request removes it from Activity.

## Getting started

1. Click the Minnal Client icon in the Activity Bar.
2. Press **New Request** (`Ctrl+Alt+N`), enter a URL and press **Send**.
3. Create a collection with the folder button, then save requests into it.
4. Right-click a collection to add folders and requests, or edit its environment.

## Settings

| Setting | Default | Description |
|---|---|---|
| `minnal.requestTimeout` | `900000` (15 min) | Request timeout in milliseconds. |
| `minnal.followRedirects` | `true` | Follow HTTP redirects automatically. |
| `minnal.historyLimit` | `200` | Maximum requests kept in Activity. |

## Development

```
npm install
npm run compile     # builds src/ to out/
npm run watch       # rebuild on save
```

Press **F5** in VS Code to run the extension in a development window. Changes in `media/` need only a window reload; changes in `src/` need a compile first.

Build an installable package:

```
npx vsce package
```

Your data is stored in a single JSON file (`minnal.json`) in the extension's global storage folder.

## Roadmap

Import and export (Postman, OpenAPI, cURL), code generation, OAuth 2.0, variable extraction from responses, cookie jar, SSL toggle and proxy. See [SPEC.md](SPEC.md) for the full specification.

## License

MIT
