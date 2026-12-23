# Contributing

Bug reports, ideas and pull requests are welcome. Open an issue before a large change, so we can
agree on it first. Small fixes can go straight to a pull request.

## Report a bug

[Open an issue](https://github.com/fonchaves/orca-prompt-coach/issues) with your Orca version, your
operating system, the provider and model, and what you expected to happen. `orca plugin logs` may
help. Remove API keys and anything private from drafts and screenshots.

For a security problem, follow [SECURITY.md](SECURITY.md) instead.

## Set up

You need the Orca desktop app with its `orca` command, and Node.js.

```sh
npm install              # TypeScript and Node typings, for type checking only
orca plugin types .      # Orca's typings, into .orca/
npm run verify           # type check, tests, manifest validation
orca plugin dev load .   # load this folder in Orca and reload it on save
```

The tests run against fake CLIs and a stubbed `fetch`, so they use no quota and need no keys.

To call the loaded plugin's worker without the panel (this uses your real provider):

```sh
orca plugin dev request . reviewPrompt --data '{"text":"Refactor @src/auth.ts para evitar race condition"}'
orca plugin logs local.prompt-coach
```

## Find your way around

- `src/protocol.ts`: the typed contract between panel and worker, and the default settings
- `src/worker/`: providers, prompt, reply parsing, token check, settings, project hints
- `src/panel/`: the sidebar page, its four views and the glossary rules
- `test/`: worker and unit tests

## Project rules

- No runtime dependencies and no build step. Orca loads the TypeScript sources directly.
- No new capability in `orca-plugin.json` without an issue first: every one widens what people approve.
- Never log or display keys, and never log drafts. Logs hold provider ids, durations and error codes.
- Agent CLIs run as text tools: no shell, an empty folder, tools off or blocked, draft through stdin.
- Model output reaches the page as text, never as HTML.
- Code, comments, docs and interface text are in English.

## Add a provider

1. In `src/protocol.ts`, add its id, label and default model. A CLI also needs its default command and
   the id Orca gives that agent.
2. For a CLI, describe it in `src/worker/providers/agent-cli.ts`: arguments, reply format, and the
   sign-in and update commands. Check that it cannot read a file when a draft asks it to.
3. For an API, add a file in `src/worker/providers/`, then connect it in `review-service.ts`,
   `models.ts` and `settings.ts` (the name of its secret).
4. Add a test in `test/worker.test.ts` and a row in the README's provider table.

Many services already work through the OpenAI-compatible provider, so try that one first.

## Pull requests

Keep each one to a single change, run `npm run verify`, and add a screenshot when the panel looks
different. Say which providers you tried for real. Leave `version` alone; it changes at release.

## Release (maintainers)

From an up-to-date `main` with nothing uncommitted, and with the GitHub CLI (`gh`) signed in:

```sh
npm run release -- 0.1.1 --dry-run   # checks everything, sends nothing
npm run release -- 0.1.1             # asks before it commits, tags and pushes
```

The script sets the version in every file, runs `npm run verify`, pushes the commit with its tag and
creates the GitHub release. The notes list the commits since the last version; to write your own, add
a Markdown file kept outside the repository: `npm run release -- 0.1.1 ~/notes.md`.

Orca checks each tag before listing it. A listed version cannot be changed, so a fix always needs a
new number. People who installed from the catalog get it automatically, 12 hours or more after it is
listed.

## License

By contributing, you agree that your work is licensed under [GPL-3.0](LICENSE), like the rest of the
project.
