import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { cp, lstat, mkdir, opendir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rootPackage = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const version = process.env.RELEASE_VERSION || rootPackage.version;
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error(`Invalid release version: ${version}`);

const outputDirectory = path.join(root, 'dist');
const bundleName = `Themis-server-${version}`;
const bundleDirectory = path.join(outputDirectory, bundleName);
const archive = path.join(outputDirectory, `${bundleName}.zip`);

const run = (command, args, options = {}) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { stdio: 'inherit', ...options });
  child.once('error', reject);
  child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${command} exited with status ${code}`)));
});

async function addDirectory(zip, directory, archivePath) {
  for await (const entry of await opendir(directory)) {
    const source = path.join(directory, entry.name);
    const destination = path.posix.join(archivePath, entry.name);
    const status = await lstat(source);
    if (status.isSymbolicLink()) continue;
    if (status.isDirectory()) await addDirectory(zip, source, destination);
    else if (status.isFile()) zip.file(destination, await readFile(source), { unixPermissions: status.mode });
  }
}

const writeArchive = async (source, destination) => {
  const zip = new JSZip();
  await addDirectory(zip, source, path.basename(source));
  await new Promise((resolve, reject) => {
    const output = createWriteStream(destination, { mode: 0o644 });
    output.once('error', reject);
    output.once('finish', resolve);
    zip.generateNodeStream({ streamFiles: true, compression: 'DEFLATE', compressionOptions: { level: 9 } })
      .once('error', reject)
      .pipe(output);
  });
};

await rm(bundleDirectory, { recursive: true, force: true });
await rm(archive, { force: true });
await mkdir(path.join(bundleDirectory, 'apps'), { recursive: true });

for (const filename of ['server.js', 'package.json', 'package-lock.json', '.env.example', 'README.md']) {
  await cp(path.join(root, filename), path.join(bundleDirectory, filename));
}
await cp(path.join(root, 'apps/server'), path.join(bundleDirectory, 'apps/server'), {
  recursive: true,
  filter: source => !source.includes(`${path.sep}test${path.sep}`)
});
await cp(path.join(root, 'docs/server-installation.md'), path.join(bundleDirectory, 'INSTALL.md'));
await writeFile(path.join(bundleDirectory, 'VERSION'), `${version}\n`);

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
await run(npm, ['ci', '--omit=dev', '--workspace', '@domino/server', '--include-workspace-root', '--ignore-scripts'], { cwd: bundleDirectory });
await writeArchive(bundleDirectory, archive);
await rm(bundleDirectory, { recursive: true, force: true });
console.log(`Created ${path.relative(root, archive)}`);
