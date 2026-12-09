# Claude Accounts

Use more than one Claude Code account in VS Code without logging out of your main one.

## How it works

Claude Code keeps each login in a config folder (`~/.claude` by default) and honors the `CLAUDE_CONFIG_DIR` environment variable. This extension:

- keeps a list of accounts (name + config folder)
- writes `CLAUDE_CONFIG_DIR` into your **User** settings (`claudeCode.environmentVariables`; the Claude Code extension only allows this setting at User level). User settings are per VS Code Profile, so use one profile per account
- can open a terminal that runs `claude` as any account (the most reliable option)
- shows the active account in the status bar

Your default account (`~/.claude`) is never touched.

## Commands (Ctrl/Cmd+Shift+P)

- **Claude Accounts: Add Account** - name it, folder is created, then log in once
- **Claude Accounts: Import Settings From Another Account** - pick a source (default, a saved account, or any folder) and a target, then tick exactly which items to copy (CLAUDE.md, settings, skills, agents, commands, MCP servers, history...). The list is read live from the source folder. Logins are never copied; the source is never modified.
- **Claude Accounts: Remove Account** - remove from the list, optionally deleting its folder (login included)
- **Claude Accounts: Switch Account for This Workspace**
- **Claude Accounts: Use Default Account in This Workspace**
- **Claude Accounts: Open Claude CLI Terminal with Account**

## Notes

- Requires the Claude Code extension (it provides the `claudeCode.environmentVariables` setting) and, for the terminal command, the standalone `claude` CLI.
- Setup: create a second profile (Settings gear > Profiles > Create Profile), switch to it, install this extension there, then run Switch Account. Windows using the other profile keep the default account.
- Without profiles, switching changes the account for all VS Code windows.
- Some Claude Code extension versions only partly honor `CLAUDE_CONFIG_DIR` (side panels like usage may still show the default account). The terminal command always works.

## Updates (via GitHub Releases)

The extension checks the latest Release of `claudeAccounts.updateRepo` (default `sharathlingam/claude-switcher`) for a newer `.vsix`, installs it and asks you to reload. The repo is public, so no sign-in or token is needed.

- Manual: **Claude Accounts: Check for Updates**
- Automatic: shortly after VS Code starts (setting `claudeAccounts.checkUpdatesOnStartup`)

### Publishing a new version

```bash
./scripts/release.sh patch   # or minor / major
```

This bumps the version, builds the `.vsix`, commits, tags, pushes, and creates a GitHub Release with the `.vsix` attached (needs `gh auth login` once).
