import { app, BrowserWindow, ipcMain, session, shell } from 'electron';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { constants, watch } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import { onlyOfficeArguments, onlyOfficeCommandPrefix } from './onlyoffice-launch.js';

// Keep the established internal configuration directory while presenting the
// new product name in Linux launchers, windows and system integration.
app.setName('Themis');
app.setPath('userData', path.join(app.getPath('appData'), 'Domino'));
const sourceDirectory = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({
  // Installed desktop launchers do not inherit a project .env. Prefer a
  // per-user file while retaining the suite-level file during development.
  path: [path.join(app.getPath('userData'), '.env'), path.resolve(sourceDirectory, '../../../.env')],
  quiet: true
});

const waylandSession = process.platform === 'linux' && (process.env.XDG_SESSION_TYPE === 'wayland' || Boolean(process.env.WAYLAND_DISPLAY));
if (waylandSession) {
  app.commandLine.appendSwitch('ozone-platform', 'wayland');
  app.commandLine.appendSwitch('enable-features', 'WaylandWindowDecorations');
}

const allowUntrustedServerCertificate = process.env.DOMINO_SERVER_TLS_ALLOW_UNTRUSTED === 'true';

const loopbackHosts = new Set(['localhost', '127.0.0.1', '::1']);
const validateServerUrl = value => {
  const clean = String(value || '').trim();
  if (!clean) throw new Error('Enter the URL of your Themis server.');
  let parsed;
  try { parsed = new URL(clean); } catch { throw new Error('Enter a valid server URL, including http:// or https://.'); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('The Themis server URL must use http:// or https://.');
  if (parsed.username || parsed.password) throw new Error('The Themis server URL must not contain credentials.');
  if (parsed.protocol !== 'https:' && !loopbackHosts.has(parsed.hostname)) throw new Error('Remote Themis servers must use HTTPS.');
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) throw new Error('Enter only the Themis server origin, without a path, query or fragment.');
  return parsed;
};
let serverUrl = null, allowedOrigin = null, serverConfigurationError = '';
if (process.env.DOMINO_SERVER_URL?.trim()) {
  try {
    const parsed = validateServerUrl(process.env.DOMINO_SERVER_URL);
    serverUrl = parsed.origin;
    allowedOrigin = parsed.origin;
  } catch (error) { serverConfigurationError = error.message; }
}
const desktopEnvironmentPath = path.join(app.getPath('userData'), '.env');
const setupPagePath = path.join(sourceDirectory, 'setup.html');
const setupPageUrl = pathToFileURL(setupPagePath).href;
const requireSetupPage = event => {
  if (event.senderFrame.url !== setupPageUrl) throw new Error('Server setup is only available from the desktop connection screen.');
};

async function saveServerUrl(value) {
  const parsed = validateServerUrl(value);
  await mkdir(path.dirname(desktopEnvironmentPath), { recursive: true, mode: 0o700 });
  const existing = await readFile(desktopEnvironmentPath, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  const line = `DOMINO_SERVER_URL=${parsed.origin}`;
  const lines = existing.split(/\r?\n/);
  const index = lines.findIndex(item => /^\s*DOMINO_SERVER_URL\s*=/.test(item));
  if (index >= 0) lines[index] = line;
  else {
    while (lines.length && !lines.at(-1)) lines.pop();
    lines.push(line);
  }
  const temporaryPath = `${desktopEnvironmentPath}.tmp`;
  await writeFile(temporaryPath, `${lines.join('\n')}\n`, { mode: 0o600 });
  await rename(temporaryPath, desktopEnvironmentPath);
  return parsed.origin;
}

const safeExternalUrl = value => {
  try { return ['http:', 'https:'].includes(new URL(value).protocol); }
  catch { return false; }
};

const editorSessions = new Map();
let quitting = false;
const fileHash = value => createHash('sha256').update(value).digest('hex');
const commandSucceeds = (command, args) => new Promise(resolve => {
  const child = spawn(command, args, { stdio: 'ignore' });
  child.once('error', () => resolve(false));
  child.once('exit', code => resolve(code === 0));
});
const safeDocumentUrl = value => {
  if (!allowedOrigin) throw new Error('No Themis server is linked.');
  const parsed = new URL(value, allowedOrigin);
  if (parsed.origin !== allowedOrigin || !/^\/api\/dossiers\/[^/]+\/documents\/[^/]+$/.test(parsed.pathname)) throw new Error('Invalid Themis document URL.');
  return parsed;
};

async function onlyOfficeExecutable() {
  const candidates = [
    process.env.ONLYOFFICE_DESKTOP_PATH,
    '/opt/onlyoffice/desktopeditors/DesktopEditors',
    '/usr/bin/onlyoffice-desktopeditors',
    '/usr/bin/desktopeditors',
    '/snap/bin/onlyoffice-desktopeditors'
  ].filter(Boolean);
  const flatpakSpawn = '/usr/bin/flatpak-spawn';
  const inFlatpak = await access('/.flatpak-info', constants.R_OK).then(() => true).catch(() => false);
  const canSpawnOnHost = inFlatpak && await access(flatpakSpawn, constants.X_OK).then(() => true).catch(() => false);
  for (const candidate of candidates) {
    const executable = path.resolve(candidate);
    if (canSpawnOnHost && await commandSucceeds(flatpakSpawn, ['--host', 'test', '-x', executable])) {
      return { executable, hostLaunch: true };
    }
    try { await access(executable, constants.X_OK); return { executable, hostLaunch: false }; } catch {}
  }
  throw new Error('ONLYOFFICE Desktop Editors was not found. Install it or set ONLYOFFICE_DESKTOP_PATH in .env.');
}

async function onlyOfficeDisplay({ executable, hostLaunch }) {
  const platforms = path.join(path.dirname(executable), 'platforms');
  const flatpakSpawn = '/usr/bin/flatpak-spawn';
  const plugins = hostLaunch ? [] : await readdir(platforms).catch(() => []);
  const requested = process.env.ONLYOFFICE_QT_PLATFORM?.trim();
  const hostWaylandPlugins = ['libqwayland-egl.so', 'libqwayland-generic.so'];
  const hasWayland = hostLaunch
    ? (await Promise.all(hostWaylandPlugins.map(plugin => commandSucceeds(flatpakSpawn, ['--host', 'test', '-e', path.join(platforms, plugin)])))).some(Boolean)
    : plugins.some(plugin => /^libqwayland.*\.so$/i.test(plugin));
  const platform = requested || (hasWayland && waylandSession ? 'wayland' : 'xcb');
  if (platform === 'wayland' && !hasWayland) {
    throw new Error('ONLYOFFICE_QT_PLATFORM=wayland was requested, but this ONLYOFFICE installation has no Qt Wayland plugin. Remove the override to use its XWayland-compatible XCB build.');
  }
  if (platform !== 'xcb') {
    return hostLaunch
      ? { command: flatpakSpawn, commandPrefix: onlyOfficeCommandPrefix({ executable, hostLaunch, platform }), platform, environment: process.env, hostLaunch: true }
      : { command: executable, commandPrefix: [], platform, environment: { ...process.env, QT_QPA_PLATFORM: platform }, hostLaunch: false };
  }

  // Current ONLYOFFICE packages bundle the Qt libraries required by libqxcb,
  // but the plugin's own RUNPATH does not point back to this directory. Without
  // an explicit path it can load a newer system Qt library and abort at startup.
  const libraryDirectory = path.dirname(executable);
  const libraryPath = [libraryDirectory, process.env.LD_LIBRARY_PATH].filter(Boolean).join(':');

  if (hostLaunch) {
    return { command: flatpakSpawn, commandPrefix: onlyOfficeCommandPrefix({ executable, hostLaunch, platform: 'xcb', libraryPath }), platform: 'xcb', environment: process.env, hostLaunch: true };
  }

  const sockets = await readdir('/tmp/.X11-unix').catch(() => []);
  const availableDisplays = new Set(sockets.filter(name => /^X\d+$/.test(name)).map(name => `:${name.slice(1)}`));
  let display = process.env.ONLYOFFICE_DISPLAY?.trim() || process.env.DISPLAY?.trim();
  const localDisplay = display?.match(/^(?:unix\/)?(:\d+)(?:\.\d+)?$/)?.[1];
  if (localDisplay && !availableDisplays.has(localDisplay)) display = '';
  if (!display && availableDisplays.size) display = [...availableDisplays][0];
  if (!display) {
    throw new Error('This ONLYOFFICE build only supports X11, but no working X11/XWayland display exists. Install and enable XWayland, then sign out and back in; alternatively install an ONLYOFFICE build with Qt Wayland support.');
  }
  return { command: executable, commandPrefix: [], platform, environment: { ...process.env, DISPLAY: display, LD_LIBRARY_PATH: libraryPath, QT_QPA_PLATFORM: 'xcb' }, hostLaunch: false };
}

function sendEditorStatus(webContents, detail) {
  if (!webContents.isDestroyed()) webContents.send('domino:document-editor-status', detail);
}

async function openDocumentEditor(event, details) {
  let downloadUrl, uploadUrl;
  try {
    downloadUrl = safeDocumentUrl(details?.downloadUrl);
    uploadUrl = safeDocumentUrl(details?.uploadUrl);
  } catch { throw new Error('The requested document is outside this Themis server.'); }
  if (downloadUrl.href !== uploadUrl.href) throw new Error('Document download and save targets do not match.');
  if (new URL(event.senderFrame.url).origin !== allowedOrigin) throw new Error('Document editing is only available from Themis.');
  const csrfToken = String(details?.csrfToken || '');
  if (!csrfToken) throw new Error('The Themis session is missing its save token. Sign in again.');
  const editor = await onlyOfficeExecutable();
  const launch = await onlyOfficeDisplay(editor);
  const response = await session.defaultSession.fetch(downloadUrl.href, { credentials: 'include', cache: 'no-store' });
  if (!response.ok) throw new Error(`Could not download the document (${response.status}).`);
  let revision = response.headers.get('etag');
  if (!revision) throw new Error('The server did not provide a document revision.');
  const initial = Buffer.from(await response.arrayBuffer());
  const temporaryRoot = launch.hostLaunch ? path.join(app.getPath('userData'), 'onlyoffice-sessions') : app.getPath('temp');
  if (launch.hostLaunch) await mkdir(temporaryRoot, { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(path.join(temporaryRoot, 'domino-onlyoffice-'));
  const filename = path.basename(String(details?.name || 'document')).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 180) || 'document';
  const localPath = path.join(directory, filename);
  await writeFile(localPath, initial, { mode: 0o600 });
  const sessionId = path.basename(directory);
  let lastHash = fileHash(initial), timer, stopped = false, saveFailed = false, saveChain = Promise.resolve();

  const performSave = async () => {
    if (stopped) return;
    try {
      const content = await readFile(localPath);
      const currentHash = fileHash(content);
      if (currentHash === lastHash) return;
      sendEditorStatus(event.sender, { sessionId, state: 'saving', message: `Saving ${filename}…` });
      const saved = await session.defaultSession.fetch(uploadUrl.href, {
        method: 'PUT', credentials: 'include', cache: 'no-store',
        headers: { 'content-type': 'application/octet-stream', 'x-csrf-token': csrfToken, 'if-match': revision },
        body: content
      });
      const result = await saved.json().catch(() => ({}));
      if (!saved.ok) {
        if (saved.status === 409) stopped = true;
        throw new Error(result.error || `Save failed (${saved.status}).`);
      }
      revision = `"${result.revision}"`;
      lastHash = currentHash;
      saveFailed = false;
      sendEditorStatus(event.sender, { sessionId, state: 'saved', message: `${filename} saved to Themis` });
    } catch (error) {
      saveFailed = true;
      sendEditorStatus(event.sender, { sessionId, state: 'error', message: `Could not save ${filename}: ${error.message} Recovery copy: ${localPath}` });
    }
  };
  const save = () => {
    saveChain = saveChain.then(performSave, performSave);
    return saveChain;
  };

  const watcher = watch(directory, (_eventType, changed) => {
    if (changed && String(changed) !== filename) return;
    clearTimeout(timer);
    timer = setTimeout(save, 1200);
  });
  editorSessions.set(sessionId, { watcher, directory, save, preserve: () => saveFailed });
  let editorError = '';
  const child = spawn(launch.command, onlyOfficeArguments(launch.commandPrefix, localPath), { env: launch.environment, stdio: ['ignore', 'ignore', 'pipe'] });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { editorError = `${editorError}${chunk}`.slice(-4000); });
  try { await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); }); }
  catch (error) {
    watcher.close(); editorSessions.delete(sessionId);
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  child.once('exit', (code, signal) => {
    clearTimeout(timer); timer = setTimeout(save, 500);
    if (code && code !== 0 || signal) {
      const reason = editorError.trim().split('\n').slice(-2).join(' ') || `exit ${code ?? signal}`;
      sendEditorStatus(event.sender, { sessionId, state: 'error', message: `ONLYOFFICE stopped before editing ${filename}: ${reason}` });
    }
  });
  return { sessionId, filename };
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: '#e8e4d7',
    title: 'Themis',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: path.join(sourceDirectory, 'preload.cjs') }
  });
  if (!serverUrl) {
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => { if (url !== setupPageUrl) event.preventDefault(); });
    window.loadFile(setupPagePath);
    return;
  }
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (new URL(url).origin !== allowedOrigin && safeExternalUrl(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    try { if (new URL(url).origin !== allowedOrigin) event.preventDefault(); }
    catch { event.preventDefault(); }
  });
  window.loadURL(serverUrl);
}

app.whenReady().then(() => {
  ipcMain.handle('domino:get-server-setup', event => {
    requireSetupPage(event);
    return { configuredUrl: process.env.DOMINO_SERVER_URL || '', error: serverConfigurationError };
  });
  ipcMain.handle('domino:save-server-url', async (event, value) => {
    requireSetupPage(event);
    const savedUrl = await saveServerUrl(value);
    process.env.DOMINO_SERVER_URL = savedUrl;
    setTimeout(() => { app.relaunch(); app.exit(0); }, 250);
    return { url: savedUrl };
  });
  ipcMain.handle('domino:edit-document', openDocumentEditor);
  app.on('certificate-error', (event, _webContents, url, _error, _certificate, callback) => {
    event.preventDefault();
    let isDominoOrigin = false;
    try { isDominoOrigin = new URL(url).origin === allowedOrigin; } catch {}
    callback(allowUntrustedServerCertificate && isDominoOrigin);
  });
  const allowDominoNotification = (webContents, permission, requestingUrl = '') => {
    if (permission !== 'notifications' || !allowedOrigin) return false;
    try { return new URL(requestingUrl || webContents.getURL()).origin === allowedOrigin; }
    catch { return false; }
  };
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin) => allowDominoNotification(webContents, permission, requestingOrigin));
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => callback(allowDominoNotification(webContents, permission, details?.requestingUrl)));
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('before-quit', event => {
  if (quitting || !editorSessions.size) return;
  event.preventDefault();
  quitting = true;
  Promise.all([...editorSessions.values()].map(async ({ watcher, directory, save, preserve }) => {
    watcher.close();
    await save();
    if (!preserve()) await rm(directory, { recursive: true, force: true }).catch(() => {});
  })).finally(() => { editorSessions.clear(); app.quit(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

