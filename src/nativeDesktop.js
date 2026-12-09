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
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { AppLauncher } from '@capacitor/app-launcher';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { isTauriEnv } from './localFs.js';

export function isCapacitorNative() {
  try {
    return Capacitor.isNativePlatform();
  } catch (_e) {
    return false;
  }
}

export function getCapacitorPlatform() {
  try {
    return Capacitor.getPlatform(); // 'android' | 'ios' | 'web'
  } catch (_e) {
    return 'web';
  }
}

// Convert UUID string to deterministic positive 31-bit Java int (1000 .. 2000000000)
function stringToPositiveInt31(str) {
  let hash = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 1999990000) + 1000;
}

// ==================== SYSTEM & BACKGROUND NOTIFICATIONS ====================
const MOBILE_CHANNEL_ID = 'matrix_reminders_high';
let notifPermStateCache = null; // 'granted' | 'denied' | 'default' | 'unsupported'
let mobileExactAlarmCache = 'granted'; // 'granted' | 'denied'
let mobileChannelReady = false;

async function ensureMobileNotificationChannel() {
  if (!isCapacitorNative() || mobileChannelReady) return;
  if (getCapacitorPlatform() === 'android') {
    try {
      await LocalNotifications.createChannel({
        id: MOBILE_CHANNEL_ID,
        name: '日程准点与后台提醒',
        description: 'Matrix Note 锁屏与后台准点日程横幅、响铃及震动提醒',
        importance: 5, // IMPORTANCE_HIGH: Heads-up banner + sound
        visibility: 1, // VISIBILITY_PUBLIC: Show on lock screen
        vibration: true,
        lights: true,
        lightColor: '#3B82F6',
      });
    } catch (_e) {}
  }
  mobileChannelReady = true;
}

export async function initNativeNotificationsOnBoot() {
  if (isCapacitorNative()) {
    await ensureMobileNotificationChannel();
    try {
      let status = await LocalNotifications.checkPermissions();
      if (status.display === 'prompt' || status.display === 'prompt-with-rationale') {
        // Proactively prompt user on first mobile launch so background reminders work right away
        status = await LocalNotifications.requestPermissions();
      }
      notifPermStateCache = status.display === 'granted' ? 'granted' : status.display === 'denied' ? 'denied' : 'default';

      if (getCapacitorPlatform() === 'android') {
        try {
          const exact = await LocalNotifications.checkExactNotificationSetting();
          mobileExactAlarmCache = exact?.exact_alarm === 'granted' ? 'granted' : 'denied';
        } catch (_e) {
          mobileExactAlarmCache = 'granted';
        }
      }
      return notifPermStateCache;
    } catch (_e) {
      notifPermStateCache = 'default';
      return 'default';
    }
  }

  return await checkNativeNotificationState();
}

export async function checkNativeNotificationState() {
  if (isCapacitorNative()) {
    await ensureMobileNotificationChannel();
    try {
      const status = await LocalNotifications.checkPermissions();
      notifPermStateCache =
        status.display === 'granted' ? 'granted' : status.display === 'denied' ? 'denied' : 'default';
      if (getCapacitorPlatform() === 'android') {
        try {
          const exact = await LocalNotifications.checkExactNotificationSetting();
          mobileExactAlarmCache = exact?.exact_alarm === 'granted' ? 'granted' : 'denied';
        } catch (_e) {}
      }
      return notifPermStateCache;
    } catch (_e) {
      return 'default';
    }
  }

  if (isTauriEnv()) {
    try {
      const granted = await isPermissionGranted();
      notifPermStateCache = granted ? 'granted' : 'default';
      return notifPermStateCache;
    } catch (_e) {
      return 'default';
    }
  }

  if (typeof window !== 'undefined' && 'Notification' in window) {
    notifPermStateCache = Notification.permission;
    return Notification.permission;
  }
  notifPermStateCache = 'unsupported';
  return 'unsupported';
}

export function getCachedNotificationState() {
  if (notifPermStateCache) return notifPermStateCache;
  if (isTauriEnv()) return 'granted';
  if (isCapacitorNative()) return 'default';
  if (typeof window !== 'undefined' && 'Notification' in window) {
    return Notification.permission;
  }
  return 'unsupported';
}

export function getMobileExactAlarmState() {
  return mobileExactAlarmCache;
}

export async function openMobileExactAlarmSettings() {
  if (!isCapacitorNative() || getCapacitorPlatform() !== 'android') return true;
  try {
    const res = await LocalNotifications.changeExactNotificationSetting();
    mobileExactAlarmCache = res?.exact_alarm === 'granted' ? 'granted' : 'denied';
    return mobileExactAlarmCache === 'granted';
  } catch (_e) {
    return false;
  }
}

export async function ensureNativeNotificationPermission() {
  if (isCapacitorNative()) {
    await ensureMobileNotificationChannel();
    try {
      let status = await LocalNotifications.checkPermissions();
      if (status.display !== 'granted') {
        status = await LocalNotifications.requestPermissions();
      }
      const granted = status.display === 'granted';
      notifPermStateCache = granted ? 'granted' : status.display === 'denied' ? 'denied' : 'default';

      if (granted && getCapacitorPlatform() === 'android') {
        try {
          const exact = await LocalNotifications.checkExactNotificationSetting();
          mobileExactAlarmCache = exact?.exact_alarm === 'granted' ? 'granted' : 'denied';
        } catch (_e) {}
      }
      return granted;
    } catch (_e) {
      return false;
    }
  }

  if (isTauriEnv()) {
    try {
      let granted = await isPermissionGranted();
      if (!granted) {
        const perm = await requestPermission();
        granted = perm === 'granted';
      }
      notifPermStateCache = granted ? 'granted' : 'default';
      return granted;
    } catch (_e) {
      return false;
    }
  }

  if (typeof window !== 'undefined' && 'Notification' in window) {
    const res = await Notification.requestPermission();
    notifPermStateCache = res;
    return res === 'granted';
  }
  return false;
}

export async function dispatchSystemNotification(title, body) {
  if (isCapacitorNative()) {
    await ensureMobileNotificationChannel();
    try {
      let status = await LocalNotifications.checkPermissions();
      if (status.display !== 'granted') {
        status = await LocalNotifications.requestPermissions();
      }
      notifPermStateCache = status.display === 'granted' ? 'granted' : 'denied';
      if (status.display === 'granted') {
        const instantId = (Math.floor(Date.now() / 500) % 900000) + 1;
        await LocalNotifications.schedule({
          notifications: [
            {
              id: instantId,
              title,
              body,
              channelId: MOBILE_CHANNEL_ID,
              schedule: {
                at: new Date(Date.now() + 450),
                allowWhileIdle: true,
              },
            },
          ],
        });
        return true;
      }
    } catch (_e) {}
    return false;
  }

  if (isTauriEnv()) {
    try {
      let granted = await isPermissionGranted();
      if (!granted) {
        const perm = await requestPermission();
        granted = perm === 'granted';
      }
      notifPermStateCache = granted ? 'granted' : 'default';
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

// Register all upcoming timeline reminders directly into Android AlarmManager / iOS UNUserNotificationCenter
// so reminders ring punctually even when the app is minimized in background or phone screen is locked!
let syncAlarmsTimer = null;
export function syncMobileScheduledNotifications(timelineItems = []) {
  if (!isCapacitorNative()) return;
  if (syncAlarmsTimer) clearTimeout(syncAlarmsTimer);

  syncAlarmsTimer = setTimeout(async () => {
    try {
      await ensureMobileNotificationChannel();
      const perm = await LocalNotifications.checkPermissions();
      if (perm.display !== 'granted') return;

      const nowMs = Date.now();
      const upcoming = [];

      for (const item of timelineItems) {
        if (!item || item.reminderMinutes < 0 || !item.time || !item.date) continue;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(item.date)) continue;
        const [y, mo, d] = item.date.split('-').map(Number);
        const [hh, mm] = String(item.time).split(':').map(Number);
        if ([y, mo, d, hh, mm].some((n) => Number.isNaN(n))) continue;

        const eventDate = new Date(y, mo - 1, d, hh, mm, 0, 0);
        const triggerMs = eventDate.getTime() - Number(item.reminderMinutes) * 60000;

        // Only schedule future alarms (at least 3 seconds ahead)
        if (triggerMs <= nowMs + 3000) continue;

        const leadLabel =
          Number(item.reminderMinutes) === 0
            ? '现在到点啦'
            : `还有 ${item.reminderMinutes} 分钟开始`;

        upcoming.push({
          triggerMs,
          schema: {
            id: stringToPositiveInt31(`${item.id}-${item.date}-${item.time}-${item.reminderMinutes}`),
            title: `🔔 ${item.time} · ${item.title || '日程提醒'}`,
            body: leadLabel + (item.notes ? `\n${item.notes}` : ''),
            channelId: MOBILE_CHANNEL_ID,
            schedule: {
              at: new Date(triggerMs),
              allowWhileIdle: true,
            },
          },
        });
      }

      // Sort soonest first and cap at 60 (respecting iOS 64 pending local notifications OS limit)
      upcoming.sort((a, b) => a.triggerMs - b.triggerMs);
      const batch = upcoming.slice(0, 60).map((u) => u.schema);

      await LocalNotifications.cancelAll();
      if (batch.length > 0) {
        await LocalNotifications.schedule({ notifications: batch });
      }
    } catch (err) {
      console.warn('Mobile background alarm sync warning:', err);
    }
  }, 350);
}

// ==================== NATIVE MOBILE JSON BACKUP SHARE ====================
export async function exportMobileJsonBackup(fileName, payloadObj) {
  if (!isCapacitorNative()) return false;
  const content = JSON.stringify(payloadObj, null, 2);
  const written = await Filesystem.writeFile({
    path: fileName,
    data: content,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  });
  await Share.share({
    title: 'Matrix Note 数据备份',
    text: 'Matrix Note 导出的 JSON 备份文件',
    url: written.uri,
    dialogTitle: '保存或分享 JSON 备份文件',
  });
  return true;
}

// ==================== NATIVE OPENER FOR HOOKS ====================
export async function openHookWithTauri(type, rawTarget) {
  const target = String(rawTarget || '').trim().replace(/^["']|["']$/g, '');
  if (!target) return;

  // Mobile Native (Android APK / iOS IPA)
  if (isCapacitorNative()) {
    if (type === 'local') {
      throw new Error('电脑本地文件路径仅在 Windows 桌面端可直接打开');
    }
    const url =
      type === 'web'
        ? /^https?:\/\//i.test(target)
          ? target
          : `https://${target}`
        : target;
    try {
      await AppLauncher.openUrl({ url });
      return { mode: 'capacitor', target: url };
    } catch (_err) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return { mode: 'capacitor-fallback', target: url };
    }
  }

  // Web Browser Fallback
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
    throw new Error('浏览器模式无法直接打开本地路径，请在 Windows 桌面端运行');
  }

  // Windows Tauri Desktop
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
      await invoke('open_hook_target', { hookType: 'scheme', target });
    }
    return { mode: 'tauri', target };
  }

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
