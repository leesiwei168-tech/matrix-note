import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow, currentMonitor } from '@tauri-apps/api/window';
import { LogicalSize, LogicalPosition, PhysicalPosition } from '@tauri-apps/api/dpi';
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';
import { openUrl, openPath } from '@tauri-apps/plugin-opener';
import {
  register,
  unregister,
  isRegistered,
} from '@tauri-apps/plugin-global-shortcut';
import { isTauriEnv } from './localFs.js';

// ==================== WINDOWS NATIVE NOTIFICATIONS ====================
let tauriNotifGrantedCache = null;

export async function checkNativeNotificationState() {
  if (isTauriEnv()) {
    try {
      const granted = await isPermissionGranted();
      tauriNotifGrantedCache = granted;
      return granted ? 'granted' : 'default';
    } catch (_e) {
      return 'default';
    }
  }
  if (typeof window !== 'undefined' && 'Notification' in window) {
    return Notification.permission;
  }
  return 'unsupported';
}

export function getCachedNotificationState() {
  if (isTauriEnv()) {
    return tauriNotifGrantedCache === null ? 'granted' : tauriNotifGrantedCache ? 'granted' : 'default';
  }
  if (typeof window !== 'undefined' && 'Notification' in window) {
    return Notification.permission;
  }
  return 'unsupported';
}

export async function ensureNativeNotificationPermission() {
  if (isTauriEnv()) {
    try {
      let granted = await isPermissionGranted();
      if (!granted) {
        const perm = await requestPermission();
        granted = perm === 'granted';
      }
      tauriNotifGrantedCache = granted;
      return granted;
    } catch (_e) {
      return false;
    }
  }
  if (typeof window !== 'undefined' && 'Notification' in window) {
    const res = await Notification.requestPermission();
    return res === 'granted';
  }
  return false;
}

export async function dispatchSystemNotification(title, body) {
  if (isTauriEnv()) {
    try {
      let granted = await isPermissionGranted();
      if (!granted) {
        const perm = await requestPermission();
        granted = perm === 'granted';
      }
      tauriNotifGrantedCache = granted;
      if (granted) {
        sendNotification({ title, body });
        return true;
      }
    } catch (_e) {}
    return false;
  }

  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, { body });
      return true;
    } catch (_e) {}
  }
  return false;
}

// ==================== NATIVE OPENER FOR HOOKS ====================
export async function openHookWithTauri(type, rawTarget) {
  const target = String(rawTarget || '').trim().replace(/^["']|["']$/g, '');
  if (!target) return;

  if (!isTauriEnv()) {
    if (type === 'web') {
      const url = /^https?:\/\//i.test(target) ? target : `https://${target}`;
      window.open(url, '_blank', 'noopener,noreferrer');
      return { mode: 'browser', target: url };
    }
    if (type === 'scheme') {
      window.location.href = target;
      return { mode: 'browser', target };
    }
    throw new Error('浏览器模式无法直接打开本地路径，请在 Tauri 桌面端运行');
  }

  if (type === 'web') {
    const url = /^https?:\/\//i.test(target) ? target : `https://${target}`;
    try {
      await openUrl(url);
    } catch (_err) {
      await invoke('open_hook_target', { hookType: 'web', target: url });
    }
    return { mode: 'tauri', target: url };
  }

  if (type === 'scheme') {
    try {
      await openUrl(target);
    } catch (_err) {
      // Custom protocols like obsidian://, notion://, vscode:// are handled via Rust OpenerExt
      await invoke('open_hook_target', { hookType: 'scheme', target });
    }
    return { mode: 'tauri', target };
  }

  // Local file, folder, or .exe
  try {
    await openPath(target);
  } catch (_err) {
    await invoke('open_hook_target', { hookType: 'local', target });
  }
  return { mode: 'tauri', target };
}

// ==================== GLOBAL SHORTCUT & MINI STICKY WINDOW ====================
const DEFAULT_SHORTCUT = 'Alt+M';
let globalShortcutActive = false;
let savedFullBounds = null;
let savedMiniPos = null;
let windowTransitionBusy = false;

export function isGlobalShortcutActive() {
  return globalShortcutActive;
}

export async function setupGlobalShortcut(onToggleMini) {
  if (!isTauriEnv()) return false;
  try {
    const already = await isRegistered(DEFAULT_SHORTCUT);
    if (already) {
      await unregister(DEFAULT_SHORTCUT);
    }
    await register(DEFAULT_SHORTCUT, (event) => {
      if (event.state === 'Pressed') {
        onToggleMini();
      }
    });
    globalShortcutActive = true;
    return true;
  } catch (err) {
    console.warn('Global shortcut registration warning:', err);
    globalShortcutActive = false;
    return false;
  }
}

export async function startNativeWindowDrag() {
  if (!isTauriEnv()) return;
  try {
    const win = getCurrentWindow();
    await win.startDragging();
  } catch (_e) {}
}

export async function minimizeNativeWindow() {
  if (!isTauriEnv()) return;
  try {
    await getCurrentWindow().minimize();
  } catch (_e) {}
}

export async function applyNativeMiniWindowMode(enableMini) {
  if (!isTauriEnv()) return;
  if (windowTransitionBusy) return;
  windowTransitionBusy = true;

  try {
    const win = getCurrentWindow();
    const isMin = await win.isMinimized();
    if (isMin) {
      await win.unminimize();
    }

    if (enableMini) {
      // Save current full window geometry before shrinking into sticky note
      try {
        const scale = await win.scaleFactor();
        const inner = await win.innerSize();
        const outerPos = await win.outerPosition();
        savedFullBounds = {
          size: inner.toLogical(scale),
          pos: new PhysicalPosition(outerPos.x, outerPos.y),
        };
      } catch (_e) {}

      const MINI_W = 336;
      const MINI_H = 385;

      await win.setMinSize(new LogicalSize(290, 260));
      await win.setDecorations(false);
      await win.setResizable(false);
      await win.setAlwaysOnTop(true);
      await win.setSize(new LogicalSize(MINI_W, MINI_H));

      if (savedMiniPos) {
        await win.setPosition(savedMiniPos);
      } else {
        try {
          const monitor = await currentMonitor();
          if (monitor) {
            const scale = monitor.scaleFactor || 1;
            const monLogicalW = monitor.size.width / scale;
            const monOriginX = monitor.position.x / scale;
            const monOriginY = monitor.position.y / scale;
            const targetX = Math.max(monOriginX + 16, monOriginX + monLogicalW - MINI_W - 28);
            const targetY = monOriginY + 36;
            await win.setPosition(new LogicalPosition(Math.round(targetX), Math.round(targetY)));
          }
        } catch (_e) {}
      }

      await win.show();
      await win.setFocus();
    } else {
      // Remember where user dragged the mini sticky note
      try {
        const pos = await win.outerPosition();
        savedMiniPos = new PhysicalPosition(pos.x, pos.y);
      } catch (_e) {}

      await win.setAlwaysOnTop(false);
      await win.setResizable(true);
      await win.setDecorations(true);
      await win.setMinSize(new LogicalSize(820, 560));

      if (savedFullBounds?.size) {
        await win.setSize(
          new LogicalSize(
            Math.max(880, Math.round(savedFullBounds.size.width)),
            Math.max(600, Math.round(savedFullBounds.size.height))
          )
        );
      } else {
        await win.setSize(new LogicalSize(1220, 800));
      }

      if (savedFullBounds?.pos) {
        await win.setPosition(savedFullBounds.pos);
      }

      await win.show();
      await win.setFocus();
    }
  } catch (err) {
    console.warn('Window transition warning:', err);
  } finally {
    windowTransitionBusy = false;
  }
}
