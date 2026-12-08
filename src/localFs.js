import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { exists, mkdir, readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';

export function isTauriEnv() {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__ || window.__TAURI__);
}

export function normalizeJsonTargetPath(rawPath) {
  const cleaned = String(rawPath || '').trim().replace(/^["']|["']$/g, '');
  if (!cleaned) return '';
  if (/\.json$/i.test(cleaned)) return cleaned;
  const sep = cleaned.includes('/') && !cleaned.includes('\\') ? '/' : '\\';
  return cleaned.replace(/[\\/]+$/, '') + sep + 'matrix-note-data.json';
}

export async function pickLocalFolderDialog(currentPath) {
  if (!isTauriEnv()) return null;
  const selected = await open({
    directory: true,
    multiple: false,
    title: '选择 Matrix Note 本地 JSON 存储文件夹',
    defaultPath: currentPath ? String(currentPath).replace(/[\\/][^\\/]+\.json$/i, '') : undefined,
  });
  if (!selected || typeof selected !== 'string') return null;
  return normalizeJsonTargetPath(selected);
}

export async function pickLocalJsonFileDialog(currentPath) {
  if (!isTauriEnv()) return null;
  const selected = await open({
    directory: false,
    multiple: false,
    title: '选择已有 Matrix Note JSON 数据文件',
    defaultPath: currentPath || undefined,
    filters: [{ name: 'JSON 数据文件', extensions: ['json'] }],
  });
  if (!selected || typeof selected !== 'string') return null;
  return selected;
}

export async function pickHookLocalFileDialog() {
  if (!isTauriEnv()) return null;
  const selected = await open({
    directory: false,
    multiple: false,
    title: '选择要挂载到 Hook 的本地文件或可执行程序 (.exe)',
  });
  if (!selected || typeof selected !== 'string') return null;
  return selected;
}

export async function readLocalJsonData(rawPath) {
  if (!isTauriEnv()) return null;
  const filePath = normalizeJsonTargetPath(rawPath);
  if (!filePath) return null;

  // Attempt via @tauri-apps/plugin-fs first (works whenever dialog granted scope)
  try {
    const fileExists = await exists(filePath);
    if (!fileExists) return null;
    const content = await readTextFile(filePath);
    return content ? JSON.parse(content) : null;
  } catch (_fsErr) {
    // Fallback across app restarts for arbitrary drive paths via Rust command
    const raw = await invoke('read_local_data_file', { path: filePath });
    if (!raw) return null;
    return JSON.parse(raw);
  }
}

export async function writeLocalJsonData(rawPath, payloadObj) {
  if (!isTauriEnv()) {
    throw new Error('纯本地自定义路径文件读写仅在 Tauri 桌面端可用');
  }
  const filePath = normalizeJsonTargetPath(rawPath);
  if (!filePath) {
    throw new Error('请先选择或填写有效的本地文件夹/JSON 路径');
  }
  const content = JSON.stringify(payloadObj, null, 2);

  try {
    const parentDir = filePath.replace(/[\\/][^\\/]+$/, '');
    if (parentDir && parentDir !== filePath) {
      const dirExists = await exists(parentDir);
      if (!dirExists) {
        await mkdir(parentDir, { recursive: true });
      }
    }
    await writeTextFile(filePath, content);
    return filePath;
  } catch (_fsErr) {
    // Fallback to Rust command for arbitrary Windows drives/directories across restarts
    return await invoke('write_local_data_file', {
      path: filePath,
      content,
    });
  }
}

export async function saveBackupWithDialog(defaultFileName, payloadObj) {
  if (!isTauriEnv()) return null;
  const target = await save({
    title: '导出 Matrix Note JSON 备份文件',
    defaultPath: defaultFileName,
    filters: [{ name: 'JSON 备份文件', extensions: ['json'] }],
  });
  if (!target) return null;
  await writeLocalJsonData(target, payloadObj);
  return target;
}
