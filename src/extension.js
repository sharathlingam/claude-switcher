const vscode = require('vscode');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { cmpVer, latestRelease, downloadAsset } = require('./update');

const ENV_KEY = 'CLAUDE_CONFIG_DIR';
let statusItem;

function expand(p) {
  p = (p || '').trim();
  if (p === '~') p = os.homedir();
  else if (p.startsWith('~/') || p.startsWith('~\\')) p = path.join(os.homedir(), p.slice(2));
  return path.resolve(p);
}

function getAccounts() {
  const list = vscode.workspace.getConfiguration('claudeAccounts').get('accounts') || [];
  return list.filter((a) => a && a.name && a.configDir);
}

function claudeCfg() {
  return vscode.workspace.getConfiguration('claudeCode');
}

function currentDir() {
  const vars = claudeCfg().get('environmentVariables') || [];
  const hit = vars.find((v) => v && v.name === ENV_KEY);
  return hit ? hit.value : undefined;
}

function refreshStatus() {
  if (!statusItem) return;
  const dir = currentDir();
  if (!dir) {
    statusItem.text = '$(account) Claude: default';
    statusItem.tooltip = 'Claude Code uses your default account (~/.claude). Click to switch.';
  } else {
    const acc = getAccounts().find((a) => expand(a.configDir) === path.resolve(dir));
    statusItem.text = `$(account) Claude: ${acc ? acc.name : path.basename(dir)}`;
    statusItem.tooltip = `CLAUDE_CONFIG_DIR = ${dir}\nClick to switch.`;
  }
  statusItem.show();
}

async function writeEnv(dirOrNull) {
  const cfg = claudeCfg();
  const vars = (cfg.get('environmentVariables') || []).filter((v) => v && v.name !== ENV_KEY);
  if (dirOrNull) vars.push({ name: ENV_KEY, value: dirOrNull });
  try {
    await cfg.update('environmentVariables', vars.length ? vars : undefined, vscode.ConfigurationTarget.Global);
  } catch (e) {
    vscode.window.showErrorMessage(
      `Could not update claudeCode.environmentVariables (is the Claude Code extension installed?): ${e.message}`
    );
    return false;
  }
  return true;
}

async function askReload(msg) {
  const pick = await vscode.window.showInformationMessage(msg, 'Reload Window');
  if (pick === 'Reload Window') vscode.commands.executeCommand('workbench.action.reloadWindow');
}

async function pickAccount(placeHolder) {
  const accounts = getAccounts();
  if (!accounts.length) {
    const pick = await vscode.window.showInformationMessage('No accounts saved yet.', 'Add Account');
    if (pick) vscode.commands.executeCommand('claudeAccounts.add');
    return undefined;
  }
  const item = await vscode.window.showQuickPick(
    accounts.map((a) => ({ label: a.name, description: expand(a.configDir), acc: a })),
    { placeHolder }
  );
  return item && item.acc;
}

async function cmdAdd() {
  const name = await vscode.window.showInputBox({
    prompt: 'Account name (e.g. work, personal)',
    validateInput: (v) => (!v.trim() ? 'Name required' : getAccounts().some((a) => a.name === v.trim()) ? 'Name already used' : null),
  });
  if (!name) return;
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
  const dirInput = await vscode.window.showInputBox({
    prompt: 'Config folder for this account (created if missing)',
    value: path.join(os.homedir(), `.claude-${slug}`),
  });
  if (!dirInput) return;
  const dir = expand(dirInput);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {
    vscode.window.showErrorMessage(`Could not create ${dir}: ${e.message}`);
    return;
  }
  const list = getAccounts().concat([{ name: name.trim(), configDir: dir }]);
  await vscode.workspace.getConfiguration('claudeAccounts').update('accounts', list, vscode.ConfigurationTarget.Global);
  const pick = await vscode.window.showInformationMessage(`Saved "${name.trim()}". You still need to log in once with that account.`, 'Use in This Profile', 'Open Terminal to Log In');
  if (pick === 'Use in This Profile') await useAccount({ name: name.trim(), configDir: dir });
  if (pick === 'Open Terminal to Log In') openTerminal({ name: name.trim(), configDir: dir });
}

async function useAccount(acc) {
  const dir = expand(acc.configDir);
  fs.mkdirSync(dir, { recursive: true });
  if (await writeEnv(dir)) {
    refreshStatus();
    await askReload(`Claude Code in this VS Code profile now uses "${acc.name}". Reload the window, then open the Claude panel and sign in if asked.`);
  }
}

async function cmdRemove() {
  const acc = await pickAccount('Choose the account to remove');
  if (!acc) return;
  const dir = expand(acc.configDir);
  const pick = await vscode.window.showWarningMessage(
    `Remove "${acc.name}"?`,
    { modal: true, detail: `Folder: ${dir}\n\n"Remove from list" keeps the folder and its login. "Remove and delete folder" permanently deletes the login, history and settings stored there.` },
    'Remove from list',
    'Remove and delete folder'
  );
  if (!pick) return;
  const wasActive = currentDir() && path.resolve(currentDir()) === dir;
  if (pick === 'Remove and delete folder') {
    const home = os.homedir();
    if (dir === home || dir === path.join(home, '.claude') || dir === path.parse(dir).root) {
      vscode.window.showErrorMessage(`Refusing to delete ${dir}.`);
      return;
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      vscode.window.showErrorMessage(`Could not delete ${dir}: ${e.message}`);
      return;
    }
  }
  const list = getAccounts().filter((a) => a.name !== acc.name);
  await vscode.workspace.getConfiguration('claudeAccounts').update('accounts', list, vscode.ConfigurationTarget.Global);
  if (wasActive && (await writeEnv(null))) {
    refreshStatus();
    await askReload(`Removed "${acc.name}". This VS Code profile is back on your default Claude account.`);
  } else {
    vscode.window.showInformationMessage(`Removed "${acc.name}".`);
  }
}

async function cmdSwitch() {
  const accounts = getAccounts();
  const active = currentDir() ? path.resolve(currentDir()) : null;
  const items = [
    { label: 'Default account', description: '~/.claude (your original login)', detail: active ? undefined : '$(check) active', isDefault: true },
  ].concat(
    accounts.map((a) => ({
      label: a.name,
      description: expand(a.configDir),
      detail: active && expand(a.configDir) === active ? '$(check) active' : undefined,
      acc: a,
    }))
  );
  const item = await vscode.window.showQuickPick(items, { placeHolder: 'Choose the Claude account for this VS Code profile' });
  if (!item) return;
  if (item.isDefault) await cmdUseDefault();
  else await useAccount(item.acc);
}

async function cmdUseDefault() {
  if (await writeEnv(null)) {
    refreshStatus();
    await askReload('This VS Code profile now uses your default Claude account.');
  }
}

function openTerminal(acc) {
  const dir = expand(acc.configDir);
  fs.mkdirSync(dir, { recursive: true });
  const t = vscode.window.createTerminal({ name: `Claude (${acc.name})`, env: { [ENV_KEY]: dir } });
  t.show();
  t.sendText('claude');
}

async function cmdTerminal() {
  const accounts = getAccounts();
  const items = [{ label: 'Default account', description: '~/.claude', acc: null }].concat(
    accounts.map((a) => ({ label: a.name, description: expand(a.configDir), acc: a }))
  );
  const item = await vscode.window.showQuickPick(items, { placeHolder: 'Open a terminal running claude as...' });
  if (!item) return;
  if (!item.acc) {
    const t = vscode.window.createTerminal({ name: 'Claude (default)' });
    t.show();
    t.sendText('claude');
  } else openTerminal(item.acc);
}

// ---------- Import ----------
const NEVER_COPY = new Set(['.credentials.json', '.claude.json']);
const DESCR = {
  'CLAUDE.md': 'Your global instructions',
  'settings.json': 'Settings, permissions, hooks',
  'settings.local.json': 'Local settings overrides',
  skills: 'Skills',
  agents: 'Subagents',
  commands: 'Slash commands',
  plugins: 'Plugins (may contain absolute paths, can break after copying)',
  projects: 'Conversation history per project',
  'history.jsonl': 'Prompt history',
  todos: 'Todos',
};
const DEFAULT_PICK = new Set(['CLAUDE.md', 'settings.json', 'skills', 'agents', 'commands']);

function defaultSpec() {
  const home = os.homedir();
  return { name: 'Default account', dir: path.join(home, '.claude'), json: path.join(home, '.claude.json') };
}
function toSpec(a) {
  const dir = expand(a.configDir);
  return { name: a.name, dir, json: path.join(dir, '.claude.json') };
}
function specForFolder(dir) {
  dir = path.resolve(dir);
  let json = path.join(dir, '.claude.json');
  if (!fs.existsSync(json) && path.basename(dir) === '.claude') json = path.join(path.dirname(dir), '.claude.json');
  return { name: path.basename(dir), dir, json };
}
function fmtSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
function sizeOf(p) {
  try {
    const st = fs.lstatSync(p);
    if (!st.isDirectory()) return st.size;
    let t = 0;
    for (const e of fs.readdirSync(p)) t += sizeOf(path.join(p, e));
    return t;
  } catch (e) {
    return 0;
  }
}
function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    return null;
  }
}

async function pickSpec(placeHolder, exclude, allowBrowse) {
  const items = [defaultSpec()].concat(getAccounts().map(toSpec)).filter((x) => !exclude || x.dir !== exclude.dir)
    .map((x) => ({ label: x.name, description: x.dir, spec: x }));
  if (allowBrowse) items.push({ label: '$(folder) Browse for a folder...', browse: true });
  const item = await vscode.window.showQuickPick(items, { placeHolder });
  if (!item) return undefined;
  if (item.browse) {
    const r = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Use as source', defaultUri: vscode.Uri.file(os.homedir()) });
    return r && r[0] ? specForFolder(r[0].fsPath) : undefined;
  }
  return item.spec;
}

async function cmdImport() {
  const src = await pickSpec('Import FROM which account? (source is only read, never changed)', null, true);
  if (!src) return;
  if (!fs.existsSync(src.dir)) {
    vscode.window.showErrorMessage(`Source folder does not exist: ${src.dir}`);
    return;
  }
  const dst = await pickSpec(`Import INTO which account? (source: ${src.name})`, src, false);
  if (!dst) return;
  if (path.resolve(dst.dir) === path.resolve(src.dir)) {
    vscode.window.showErrorMessage('Source and target are the same folder.');
    return;
  }

  // Build the list dynamically from what is really in the source folder.
  const entries = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Reading source account...' }, async () => {
    const out = [];
    for (const name of fs.readdirSync(src.dir).sort()) {
      if (NEVER_COPY.has(name)) continue;
      const full = path.join(src.dir, name);
      const isDir = fs.lstatSync(full).isDirectory();
      out.push({
        label: (isDir ? '$(folder) ' : '$(file) ') + name,
        description: fmtSize(sizeOf(full)),
        detail: DESCR[name],
        picked: DEFAULT_PICK.has(name),
        kind: 'file',
        name,
        full,
      });
    }
    const sj = fs.existsSync(src.json) ? readJson(src.json) : null;
    const servers = sj && sj.mcpServers ? Object.keys(sj.mcpServers) : [];
    if (servers.length) {
      out.unshift({
        label: '$(plug) MCP servers',
        description: `${servers.length} server(s)`,
        detail: servers.join(', '),
        picked: true,
        kind: 'mcp',
        servers,
      });
    }
    return out;
  });
  if (!entries.length) {
    vscode.window.showInformationMessage(`Nothing importable found in ${src.dir}.`);
    return;
  }
  const chosen = await vscode.window.showQuickPick(entries, {
    canPickMany: true,
    placeHolder: `Select what to import from "${src.name}" into "${dst.name}" (login/credentials are never copied)`,
  });
  if (!chosen || !chosen.length) return;

  const policyItem = await vscode.window.showQuickPick(
    [
      { label: 'Keep existing, add only what is missing', overwrite: false },
      { label: 'Overwrite existing files (merge into target)', overwrite: true },
    ],
    { placeHolder: 'If the target already has the same file or folder...' }
  );
  if (!policyItem) return;

  const confirm = await vscode.window.showWarningMessage(
    `Import ${chosen.length} item(s) from "${src.name}" into "${dst.name}"?`,
    {
      modal: true,
      detail: `From: ${src.dir}\nTo: ${dst.dir}\n\nItems:\n- ${chosen.map((c) => c.label.replace(/^\$\([a-z-]+\) /, '')).join('\n- ')}\n\nMode: ${policyItem.label}\nThe source is not modified.`,
    },
    'Import'
  );
  if (confirm !== 'Import') return;

  const done = [];
  const failed = [];
  fs.mkdirSync(dst.dir, { recursive: true });
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Importing...' }, async () => {
    for (const c of chosen) {
      try {
        if (c.kind === 'mcp') {
          const sj = readJson(src.json) || {};
          let tj = {};
          if (fs.existsSync(dst.json)) {
            tj = readJson(dst.json);
            if (!tj) throw new Error(`${dst.json} is not valid JSON, left untouched`);
          }
          tj.mcpServers = tj.mcpServers || {};
          for (const n of c.servers) {
            if (policyItem.overwrite || !(n in tj.mcpServers)) tj.mcpServers[n] = sj.mcpServers[n];
          }
          fs.mkdirSync(path.dirname(dst.json), { recursive: true });
          fs.writeFileSync(dst.json, JSON.stringify(tj, null, 2));
          done.push('MCP servers');
        } else {
          fs.cpSync(c.full, path.join(dst.dir, c.name), { recursive: true, force: policyItem.overwrite, errorOnExist: false });
          done.push(c.name);
        }
      } catch (e) {
        failed.push(`${c.name || 'MCP servers'}: ${e.message}`);
      }
    }
  });
  if (failed.length) vscode.window.showErrorMessage(`Imported ${done.length}, failed ${failed.length}: ${failed.join('; ')}`);
  else vscode.window.showInformationMessage(`Imported ${done.length} item(s) into "${dst.name}". Reload the window if that account is active.`);
}

// ---------- Self-update from GitHub Releases ----------
async function checkUpdates(context, interactive) {
  const cfg = vscode.workspace.getConfiguration('claudeAccounts');
  const repo = (cfg.get('updateRepo') || '').trim() || 'sharathlingam/claude-switcher';
  if (!repo) {
    if (interactive) vscode.window.showWarningMessage('Set claudeAccounts.updateRepo (owner/repo) first.');
    return;
  }
  const current = context.extension.packageJSON.version;
  try {
    // Public repo: no sign-in needed.
    const token = undefined;
    const rel = await latestRelease(repo, token);
    if (rel.notFound) {
      if (interactive) vscode.window.showWarningMessage(`No release found in ${repo}. Check the repo name and that it is public with at least one Release.`);
      return;
    }
    if (cmpVer(rel.version, current) <= 0) {
      if (interactive) vscode.window.showInformationMessage(`Claude Accounts is up to date (v${current}).`);
      return;
    }
    if (!rel.asset) {
      if (interactive) vscode.window.showWarningMessage(`Release ${rel.tag} has no .vsix file attached.`);
      return;
    }
    const pick = await vscode.window.showInformationMessage(`Claude Accounts v${rel.version} is available (you have v${current}).`, 'Install update', 'Later');
    if (pick !== 'Install update') return;
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Installing Claude Accounts v${rel.version}...` }, async () => {
      const data = await downloadAsset(repo, rel.asset, token);
      const file = path.join(os.tmpdir(), `claude-accounts-${rel.version}.vsix`);
      fs.writeFileSync(file, data);
      await vscode.commands.executeCommand('workbench.extensions.installExtension', vscode.Uri.file(file));
    });
    await askReload(`Claude Accounts v${rel.version} installed.`);
  } catch (e) {
    if (interactive) vscode.window.showErrorMessage(`Update check failed: ${e.message}`);
  }
}

function activate(context) {
  statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusItem.command = 'claudeAccounts.switch';
  context.subscriptions.push(
    statusItem,
    vscode.commands.registerCommand('claudeAccounts.switch', cmdSwitch),
    vscode.commands.registerCommand('claudeAccounts.add', cmdAdd),
    vscode.commands.registerCommand('claudeAccounts.remove', cmdRemove),
    vscode.commands.registerCommand('claudeAccounts.import', cmdImport),
    vscode.commands.registerCommand('claudeAccounts.checkUpdates', () => checkUpdates(context, true)),
    vscode.commands.registerCommand('claudeAccounts.useDefault', cmdUseDefault),
    vscode.commands.registerCommand('claudeAccounts.openTerminal', cmdTerminal),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('claudeCode.environmentVariables') || e.affectsConfiguration('claudeAccounts')) refreshStatus();
    })
  );
  refreshStatus();
  if (vscode.workspace.getConfiguration('claudeAccounts').get('checkUpdatesOnStartup')) {
    setTimeout(() => checkUpdates(context, false), 8000);
  }
}

function deactivate() { }

module.exports = { activate, deactivate };
