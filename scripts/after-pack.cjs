const fs = require('node:fs/promises')
const path = require('node:path')

async function makeInstalledApplicationReadable(target) {
  const entries = await fs.readdir(target, { withFileTypes: true })
  await Promise.all(entries.map(async (entry) => {
    const candidate = path.join(target, entry.name)
    if (entry.isSymbolicLink()) return
    if (entry.isDirectory()) {
      await fs.chmod(candidate, 0o755)
      await makeInstalledApplicationReadable(candidate)
      return
    }
    if (!entry.isFile()) return
    const current = await fs.stat(candidate)
    const executable = (current.mode & 0o111) !== 0
    await fs.chmod(candidate, executable ? 0o755 : 0o644)
  }))
}

/**
 * electron-builder preserves the caller's umask for generated resources.
 * Builds made under umask 0077 otherwise install app.asar and update metadata
 * as root-only files in /opt, so the user's Core cannot start. The installed
 * application is public program data; private state and credentials live
 * outside this directory with their own 0600/0700 policy.
 */
module.exports = async function afterPack(context) {
  await fs.chmod(context.appOutDir, 0o755)
  await makeInstalledApplicationReadable(context.appOutDir)
  // AppImage's AppRun wrapper and the final target files are created after
  // this hook. They are not part of appOutDir, so normalize the builder's
  // remaining container-generation phase as well.
  process.umask(0o022)
}
