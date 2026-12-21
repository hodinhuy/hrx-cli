import semver from 'semver'
import { spawn } from 'node:child_process'

export function updateCli() {
  const windows = process.platform === 'win32'
  // npm.cmd requires cmd.exe. No user-provided values are interpolated here.
  const bin = windows ? 'cmd.exe' : 'npm'
  const args = windows
    ? ['/d', '/s', '/c', 'npm.cmd install -g hrx-cli@latest']
    : ['install', '-g', 'hrx-cli@latest']
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: 'inherit', windowsHide: true })
    child.once('error', reject)
    child.once('exit', code => {
      if (code === 0) resolve()
      else reject(Error('Cập nhật không thành công. Kiểm tra npm và quyền cài đặt toàn cục.'))
    })
  })
}

export async function getUpdateNotice(currentVersion) {
  try {
    const response = await fetch('https://registry.npmjs.org/hrx-cli/latest', {
      signal: AbortSignal.timeout(1500),
      redirect: 'error',
    })
    if (!response.ok) return
    const latest = semver.valid((await response.json()).version)
    if (latest && semver.gt(latest, currentVersion)) {
      return `Đã có hrx-cli ${latest} trên npm (máy đang dùng ${currentVersion}).\nCập nhật bằng lệnh npm install -g hrx-cli@latest`
    }
  } catch {
    // Registry access is optional for setup, status, repair and restore.
  }
}
