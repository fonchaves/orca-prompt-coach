# Security

Prompt Coach handles API keys and starts agent CLIs with your account's access, so security reports
are especially welcome.

## Report a problem

Please do not open a public issue. Use
[**Report a vulnerability**](https://github.com/fonchaves/orca-prompt-coach/security/advisories/new),
which only the maintainer can see. Say how to reproduce it and what it exposes, and never include a
real API key.

This is a personal project, so there is no guaranteed response time. Fixes go into the newest
release, the only supported version.

## What counts

- A key that reaches the panel, the logs, a URL or another host
- A draft or a repository that makes an agent CLI read files, change files or run commands
- File contents, or names that look like secrets, sent with the project hints
- Model output that runs as HTML or code in the panel

Problems in Orca, an agent CLI or a provider's API belong to those projects. The README explains
[what the plugin can access](README.md#permissions-and-privacy).
