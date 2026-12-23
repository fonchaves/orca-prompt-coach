# Prompt Coach

![A draft prompt corrected by hand into clear English](assets/cover.png)

Your coding agent works better with a clear prompt. That is harder when English is not your first
language and you are thinking faster than you can translate.

Prompt Coach is a sidebar panel for [Orca](https://orca.dev). Write the prompt the way it comes out,
half in your own language if you need to. You get back clear technical English to paste into Claude,
Codex, Gemini or any other agent, and a short explanation of what changed.

> **Draft:** Fix the login bug, ele só acontece when the token expire. Dont change the signature of
> `refreshToken()` in @src/auth/session.ts, e adicione um teste para esse caso.
>
> **Improved:** Fix the login bug, which only happens when the token expires. Don't change the
> signature of `refreshToken()` in @src/auth/session.ts, and add a test for this case.

## What it does

- **Rewrites, without adding anything.** It is asked to keep your intent, scope and order of requests.
- **Watches your code.** Code, paths, flags, URLs and `@mentions` are compared with your draft after
  each review, and you are warned when one is missing or changed.
- **Flags ambiguity.** "Remove the old one" gets a warning and a clearer wording. Auto-copy waits
  until you have seen it.
- **Teaches you.** Up to three tips per review, plus a glossary that counts the phrases you keep
  missing. Pin, edit and export it as Markdown or JSON.
- **Uses the plan you have.** Run it on your Claude, Codex, Antigravity or Copilot subscription, an
  API key, or a local model.

| | |
| --- | --- |
| ![Draft and improved prompt](assets/screen-review.png) | ![Flagged ambiguities](assets/screen-ambiguity.png) |
| ![Glossary of corrected phrases](assets/screen-glossary.png) | ![Provider settings](assets/screen-providers.png) |

## Use it

Needs the Orca desktop app, 1.4.291 or newer.

1. Open the **Prompt Coach** panel in the sidebar.
2. Write a draft and press Cmd/Ctrl+Enter.
3. Edit the result if you like, then copy it. Auto-copy works on macOS; elsewhere, use **Copy**.

**History** keeps past drafts to search and reload. **Settings** holds everything below.

## Providers

| Provider | Needs | Default model |
| --- | --- | --- |
| Claude CLI (default) | `claude auth login` | `claude-haiku-5-5` |
| Codex CLI | `codex login` | `gpt-6-luna` |
| Antigravity CLI | `agy login` | `gemini-helium` |
| GitHub Copilot CLI | `copilot login` | `auto` |
| Anthropic API | [API key](https://platform.claude.com/) | `claude-haiku-5-5` |
| Gemini API (default fallback) | [API key](https://aistudio.google.com/) | `gemini-3.8-flash` |
| OpenAI-compatible API | Base URL, model, and a key if the server wants one | none |

- The model lists for the CLIs come from Orca, and those for the APIs from the provider. You can
  also type any model id.
- The OpenAI-compatible option covers OpenAI, OpenRouter, Groq, and local servers such as Ollama
  (`http://localhost:11434/v1`) and LM Studio (`http://localhost:1234/v1`).
- The fallback runs when the primary provider fails, unless you cancelled. An API that is not set
  up is skipped.
- If a CLI is not found, put its full path under Advanced in Settings. The CLIs were tested on macOS; on Windows,
  point to an `.exe`, because `.cmd` launchers cannot be started directly.

## Permissions and privacy

Orca warns that this plugin runs its own code with your account's access. That applies to every
plugin with a worker, and Prompt Coach needs one: a sandboxed Orca panel cannot reach the network or
start a CLI. This is what the worker does with that access:

- **Starts** the CLI you selected, `orca` to list agents and models, `git status`, and `pbcopy` for
  auto-copy on macOS. None goes through a shell.
- **Connects** only to the API you selected. There is no telemetry. Keys go in a header, never in a
  URL, never over plain `http://` to another computer, and never follow a redirect.
- **Reads**, when project hints are on, the root file names and `package.json` of the focused
  workspace to detect the stack.
- **Runs agent CLIs as text tools**: in a new empty folder, with their tools turned off or blocked.
  Codex also runs in its read-only sandbox.

What leaves your computer is the draft and, with project hints on, the workspace, project and
branch names, the detected stack and up to 20 names of changed files. Names that look like secrets
are left out, and file contents are never sent. Turn the hints off in Settings.

API keys live in Orca's encrypted secrets store. The panel only learns whether a key is set, and logs
hold provider ids, durations and error codes. The draft, history (last 200) and glossary (500
entries) stay in the panel's local storage. Antigravity is the one CLI with no option to skip saving:
it keeps each review in its own conversation history.

## Develop

```sh
npm install                 # TypeScript and Node typings, for type checking only
npm run verify              # type check, tests, manifest validation
orca plugin dev load .      # load this folder in Orca and reload it on save
```

There is no build step and no runtime dependency.

- `src/protocol.ts`: the typed contract between panel and worker, and the default settings
- `src/worker/`: providers, prompt, reply parsing, token check, settings, project hints
- `src/panel/`: the sidebar page, its four views and the glossary rules
- `test/`: runs against fake CLIs and a stubbed `fetch`, so no quota is used

To call the loaded plugin's worker without the panel (this uses the real provider):

```sh
orca plugin dev request . reviewPrompt --data '{"text":"Refactor @src/auth.ts para evitar race condition"}'
orca plugin logs local.prompt-coach
```

## License

[GPL-3.0](LICENSE)
