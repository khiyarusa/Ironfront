// Build v1.0.0 release artifacts + SHA256SUMS. Never reads binary into context; hashes files only.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const rel = path.join(root, 'release');
const version = fs.readFileSync(path.join(rel, 'VERSION'), 'utf8').trim();
const clientTar = path.join(rel, `ironfront-client-v${version}.tar.gz`);
const serverBin = path.join(rel, `ironfront-server-v${version}-linux-x64`);
const builtServer = path.join(root, 'server/target/release/ironfront-server');
if (!fs.existsSync(builtServer)) throw new Error('build server first: cargo build --release --manifest-path server/Cargo.toml --bin ironfront-server');
fs.copyFileSync(builtServer, serverBin);
fs.chmodSync(serverBin, 0o755);
execFileSync('tar', ['-czf', clientTar, '-C', root,
  'client/dist', 'client/static', 'deploy', 'docs/18-beta-runbook.md', 'release/RELEASE-NOTES.md', 'release/UNSIGNED.md', 'release/VERSION',
  'scripts/healthcheck.sh', 'scripts/backup.sh', 'scripts/refresh-world.mjs']);
const artifactFiles = [serverBin, clientTar, path.join(root, 'client/static/world/manifest.json'), path.join(rel, 'RELEASE-NOTES.md'), path.join(rel, 'UNSIGNED.md'), path.join(rel, 'VERSION')];
const sums = artifactFiles.map((f) => {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const relPath = path.relative(root, f);
  return `${sha}  ${relPath}`;
});
fs.writeFileSync(path.join(rel, 'SHA256SUMS'), sums.join('\n') + '\n');
const info = {
  version,
  builtAt: new Date().toISOString(),
  artifacts: artifactFiles.map((f) => ({ file: path.relative(root, f), bytes: fs.statSync(f).size, sha256: crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') })),
  signed: false,
  note: 'Unsigned release artifacts; verify with SHA256SUMS.',
};
fs.writeFileSync(path.join(rel, 'BUILD-INFO.json'), JSON.stringify(info, null, 2));
console.log(JSON.stringify(info, null, 2));
