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
import { Capacitor, registerPlugin } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { AppLauncher } from '@capacitor/app-launcher';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { isTauriEnv } from './localFs.js';

// Custom Android native AlarmClock plugin (registered in MainActivity.java)
const MatrixAlarm = registerPlugin('MatrixAlarm');

export function isCapacitorNative() {
  try {
    return Boolean(Capacitor.isNativePlatform());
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

// Strictly map any string/number seed into a valid 32-bit positive integer [1 .. 2147483647]
export function toSafeNotifId(seed) {
  let hash = 2166136261;
  const s = String(seed ?? 'matrix-default');
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const unsigned = hash >>> 0;
  const mapped = (unsigned % 2147480000) + 100;
  if (!Number.isInteger(mapped) || Number.isNaN(mapped) || mapped < 1 || mapped > 2147483647) {
    return 10086;
  }
  return mapped;
}

// ==================== SYSTEM & BACKGROUND NOTIFICATIONS ====================
// IMPORTANT: Android NotificationManager.IMPORTANCE_HIGH is 4 (NOT 5! Passing 5 throws IllegalArgumentException in Android AOSP!)
const MOBILE_CHANNEL_ID = 'matrix_reminders_v2';
let activeMobileChannelId = MOBILE_CHANNEL_ID;
let notifPermStateCache = null;
let mobileExactAlarmCache = 'granted';
let mobileChannelReady = false;
let lastNotifDiagError = null;
let lastScheduleModeSummary = '未调度';

function recordDiagError(stage, err) {
  const msg = err?.message || String(err);
  lastNotifDiagError = `[${stage}] ${msg}`;
  console.warn('Notification diagnostic error:', lastNotifDiagError);
}

async function ensureMobileNotificationChannel() {
  if (!isCapacitorNative()) return activeMobileChannelId;
  if (getCapacitorPlatform() !== 'android') {
    mobileChannelReady = true;
    return activeMobileChannelId;
  }
  if (mobileChannelReady) return activeMobileChannelId;

  try {
    await LocalNotifications.createChannel({
      id: MOBILE_CHANNEL_ID,
      name: '日程准点与锁屏提醒',
      description: 'Matrix Note 桌面、后台与锁屏准点横幅响铃提醒',
      importance: 4, // Android NotificationManager.IMPORTANCE_HIGH = 4
      visibility: 1, // Notification.VISIBILITY_PUBLIC = 1
      vibration: true,
      lights: true,
      lightColor: '#3B82F6',
    });

    const listed = await LocalNotifications.listChannels();
    const found = (listed?.channels || []).find((c) => c.id === MOBILE_CHANNEL_ID);
    if (found) {
      activeMobileChannelId = MOBILE_CHANNEL_ID;
    } else {
      activeMobileChannelId = 'default';
    }
    mobileChannelReady = true;
  } catch (err) {
    recordDiagError('createChannel', err);
    activeMobileChannelId = 'default';
  }
  return activeMobileChannelId;
}

async function scheduleLocalNotificationsWithFallback(notifications) {
  if (!notifications || notifications.length === 0) return { mode: 'empty' };

  let capMode = 'allowWhileIdle:true';
  try {
    await LocalNotifications.schedule({ notifications });
  } catch (firstErr) {
    recordDiagError('schedule(allowWhileIdle:true)', firstErr);
    // Automatic fallback without allowWhileIdle per diagnostic Item 4
    const downgraded = notifications.map((n) => ({
      ...n,
      schedule: n.schedule?.at ? { at: n.schedule.at } : n.schedule,
    }));
    await LocalNotifications.schedule({ notifications: downgraded });
    capMode = 'fallback(no-allowWhileIdle)';
  }

  // On Android (especially Huawei HarmonyOS / EMUI), also register AlarmClock broadcast with identical IDs
  // (setOnlyAlertOnce: true deduplicates by ID while preventing Huawei alignment deferral & Parcelable stripping)
  let hwAlarmMode = 'n/a';
  if (getCapacitorPlatform() === 'android') {
    try {
      const alarmItems = notifications
        .filter((n) => n.schedule?.at instanceof Date)
        .map((n) => ({
          id: n.id,
          triggerAtMs: n.schedule.at.getTime(),
          title: n.title || 'Matrix Note 日程提醒',
          body: n.body || '现在到点啦',
        }));
      if (alarmItems.length > 0) {
        const res = await MatrixAlarm.scheduleBatch({ notifications: alarmItems });
        hwAlarmMode = `${res?.modeUsed || 'ok'}(${res?.scheduledCount ?? alarmItems.length})`;
      }
    } catch (alarmErr) {
      hwAlarmMode = `err:${alarmErr?.message || alarmErr}`;
    }
  }

  lastScheduleModeSummary = `Cap:${capMode} | AndroidAlarm:${hwAlarmMode}`;
  return { capMode, hwAlarmMode };
}

export async function initNativeNotificationsOnBoot() {
  if (isCapacitorNative()) {
    await ensureMobileNotificationChannel();
    try {
      let status = await LocalNotifications.checkPermissions();
      if (status.display === 'prompt' || status.display === 'prompt-with-rationale') {
        status = await LocalNotifications.requestPermissions();
      }
      const enabledRes = await LocalNotifications.areEnabled().catch(() => ({ value: false }));
      const isAllowed = status.display === 'granted' || enabledRes?.value === true;
      notifPermStateCache = isAllowed ? 'granted' : status.display === 'denied' ? 'denied' : 'default';

      if (getCapacitorPlatform() === 'android') {
        try {
          const exact = await LocalNotifications.checkExactNotificationSetting();
          mobileExactAlarmCache = exact?.exact_alarm === 'granted' ? 'granted' : 'denied';
        } catch (_e) {
          mobileExactAlarmCache = 'granted';
        }
      }
      return notifPermStateCache;
    } catch (err) {
      recordDiagError('initBoot', err);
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
      const enabledRes = await LocalNotifications.areEnabled().catch(() => ({ value: false }));
      const isAllowed = status.display === 'granted' || enabledRes?.value === true;
      notifPermStateCache = isAllowed ? 'granted' : status.display === 'denied' ? 'denied' : 'default';

      if (getCapacitorPlatform() === 'android') {
        try {
          const exact = await LocalNotifications.checkExactNotificationSetting();
          mobileExactAlarmCache = exact?.exact_alarm === 'granted' ? 'granted' : 'denied';
        } catch (_e) {}
      }
      return notifPermStateCache;
    } catch (err) {
      recordDiagError('checkPermissions', err);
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
  } catch (err) {
    recordDiagError('changeExactNotificationSetting', err);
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
      const enabledRes = await LocalNotifications.areEnabled().catch(() => ({ value: false }));
      const granted = status.display === 'granted' || enabledRes?.value === true;
      notifPermStateCache = granted ? 'granted' : status.display === 'denied' ? 'denied' : 'default';

      if (granted && getCapacitorPlatform() === 'android') {
        try {
          const exact = await LocalNotifications.checkExactNotificationSetting();
          mobileExactAlarmCache = exact?.exact_alarm === 'granted' ? 'granted' : 'denied';
        } catch (_e) {}
      }
      return granted;
    } catch (err) {
      recordDiagError('requestPermissions', err);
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
    const chId = await ensureMobileNotificationChannel();
    try {
      const enabledRes = await LocalNotifications.areEnabled().catch(() => ({ value: false }));
      let status = await LocalNotifications.checkPermissions();
      if (status.display !== 'granted' && !enabledRes?.value) {
        status = await LocalNotifications.requestPermissions();
      }
      const isAllowed = status.display === 'granted' || enabledRes?.value === true;
      notifPermStateCache = isAllowed ? 'granted' : 'denied';
      if (isAllowed) {
        const instantId = toSafeNotifId(`instant-${Math.floor(Date.now() / 500)}`);
        const fireAt = new Date(Date.now() + 800);
        await scheduleLocalNotificationsWithFallback([
          {
            id: instantId,
            title: String(title || 'Matrix Note 提醒'),
            body: String(body || ''),
            channelId: chId,
            foreground: true,
            schedule: {
              at: fireAt,
              allowWhileIdle: true,
            },
          },
        ]);
        return true;
      }
    } catch (err) {
      recordDiagError('dispatchSystemNotification', err);
    }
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

// Register all upcoming timeline schedules into Android AlarmManager & LocalNotifications / iOS UNUserNotificationCenter
let syncAlarmsTimer = null;
export function syncMobileScheduledNotifications(timelineItems = []) {
  if (!isCapacitorNative()) return;
  if (syncAlarmsTimer) clearTimeout(syncAlarmsTimer);

  syncAlarmsTimer = setTimeout(async () => {
    try {
      const chId = await ensureMobileNotificationChannel();
      const [perm, enabledRes] = await Promise.all([
        LocalNotifications.checkPermissions().catch(() => ({ display: 'default' })),
        LocalNotifications.areEnabled().catch(() => ({ value: false })),
      ]);

      // Do NOT bail out prematurely if user enabled notifications manually in Huawei System Settings (areEnabled.value === true)
      if (perm.display !== 'granted' && !enabledRes?.value) {
        return;
      }

      const nowMs = Date.now();
      const upcoming = [];

      for (const item of timelineItems) {
        if (!item || Number(item.reminderMinutes) < 0 || !item.time || !item.date) continue;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(item.date)) continue;
        const [y, mo, d] = item.date.split('-').map(Number);
        const [hh, mm] = String(item.time).split(':').map(Number);
        if ([y, mo, d, hh, mm].some((n) => Number.isNaN(n))) continue;

        // Construct strictly in device local timezone
        const eventLocalDate = new Date(y, mo - 1, d, hh, mm, 0, 0);
        const remMins = Number(item.reminderMinutes) || 0;
        const triggerMs = eventLocalDate.getTime() - remMins * 60000;
        if (Number.isNaN(triggerMs) || triggerMs <= nowMs + 2000) continue;

        const triggerDate = new Date(triggerMs);
        const safeId = toSafeNotifId(`${item.id}|${item.date}|${item.time}|${remMins}`);
        const leadLabel = remMins === 0 ? '现在到点啦' : `还有 ${remMins} 分钟开始`;

        upcoming.push({
          triggerMs,
          schema: {
            id: safeId,
            title: `🔔 ${item.time} · ${item.title || '日程提醒'}`,
            body: leadLabel + (item.notes ? `\n${item.notes}` : ''),
            channelId: chId,
            foreground: true,
            schedule: {
              at: triggerDate,
              allowWhileIdle: true,
            },
          },
        });
      }

      upcoming.sort((a, b) => a.triggerMs - b.triggerMs);
      const batch = upcoming.slice(0, 60).map((u) => u.schema);

      await LocalNotifications.cancelAll();
      if (getCapacitorPlatform() === 'android') {
        await MatrixAlarm.cancelAll().catch(() => {});
      }

      if (batch.length > 0) {
        await scheduleLocalNotificationsWithFallback(batch);
      } else {
        lastScheduleModeSummary = '当前无未来待触发日程 (0 条)';
      }
    } catch (err) {
      recordDiagError('syncMobileScheduledNotifications', err);
    }
  }, 300);
}

// ==================== 5-SECOND NATIVE TEST & FULL DIAGNOSTIC READOUT ====================
function formatLocalDateTime(dtInput) {
  if (!dtInput) return '未知时间';
  const d = dtInput instanceof Date ? dtInput : new Date(dtInput);
  if (Number.isNaN(d.getTime())) return String(dtInput);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export async function collectNotificationDiagnostics(extraHeader = '') {
  const lines = [];
  if (extraHeader) lines.push(extraHeader);

  const isNative = isCapacitorNative();
  const platform = getCapacitorPlatform();
  lines.push(`1. isNativePlatform: ${isNative} (platform: ${platform}, isTauri: ${isTauriEnv()})`);

  if (!isNative) {
    lines.push(`2. Web Notification: ${typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'}`);
    lines.push(`提示：当前非手机 APK/IPA 原生环境，请在安装的手机端 App 中查看原生闹钟队列。`);
    return lines.join('\n');
  }

  try {
    const perm = await LocalNotifications.checkPermissions();
    const enabled = await LocalNotifications.areEnabled().catch((e) => ({ error: e.message }));
    lines.push(`2. checkPermissions(): ${JSON.stringify(perm)} | areEnabled(): ${JSON.stringify(enabled)}`);
  } catch (err) {
    recordDiagError('diag.checkPermissions', err);
    lines.push(`2. checkPermissions() 异常: ${err?.message || err}`);
  }

  if (platform === 'android') {
    try {
      const exact = await LocalNotifications.checkExactNotificationSetting();
      lines.push(`3. checkExactNotificationSetting(): ${JSON.stringify(exact)}`);
    } catch (err) {
      recordDiagError('diag.checkExact', err);
      lines.push(`3. checkExactNotificationSetting() 异常: ${err?.message || err}`);
    }

    try {
      const chList = await LocalNotifications.listChannels();
      const summary = (chList?.channels || [])
        .map((c) => `${c.id}(imp=${c.importance})`)
        .join(', ');
      lines.push(`4. 通知渠道: [当前绑定=${activeMobileChannelId}] 已创建=[${summary || '无'}]`);
    } catch (err) {
      lines.push(`4. listChannels() 异常: ${err?.message || err}`);
    }
  } else {
    lines.push(`3. checkExactNotificationSetting(): iOS 免此项`);
  }

  lines.push(`5. 最近调度模式: ${lastScheduleModeSummary}`);
  lines.push(`6. 捕获到的 error.message: ${lastNotifDiagError || '无 (null)'}`);

  try {
    const pending = await LocalNotifications.getPending();
    const list = pending?.notifications || [];
    lines.push(`7. getPending() 排队总数: ${list.length} 条`);
    list.slice(0, 10).forEach((n, idx) => {
      const atStr = formatLocalDateTime(n.schedule?.at);
      lines.push(`   #${idx + 1} [id=${n.id}] 触发时间=${atStr} | ${n.title || ''}`);
    });
  } catch (err) {
    recordDiagError('diag.getPending', err);
    lines.push(`7. getPending() 异常: ${err?.message || err}`);
  }

  return lines.join('\n');
}

export async function scheduleFiveSecondNativeTest() {
  lastNotifDiagError = null;

  if (!isCapacitorNative()) {
    setTimeout(() => {
      dispatchSystemNotification('🧪 5 秒定时测试通知', '桌面/网页端 5 秒延时触发成功！');
    }, 5000);
    return await collectNotificationDiagnostics('⏱️ 已启动非移动端 5 秒延时通知测试...');
  }

  let stepError = null;
  const now = new Date();
  const fireAt = new Date(now.getTime() + 5000);
  const testId = toSafeNotifId(`test5s-${Math.floor(now.getTime() / 1000)}`);

  try {
    const chId = await ensureMobileNotificationChannel();
    const enabledRes = await LocalNotifications.areEnabled().catch(() => ({ value: false }));
    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted' && !enabledRes?.value) {
      perm = await LocalNotifications.requestPermissions();
    }

    await scheduleLocalNotificationsWithFallback([
      {
        id: testId,
        title: '🔔 Matrix Note · 5 秒后台原生测试',
        body: `计划触发：${formatLocalDateTime(fireAt)}（来自系统原生闹钟队列）`,
        channelId: chId,
        foreground: true,
        schedule: {
          at: fireAt,
          allowWhileIdle: true,
        },
      },
    ]);
  } catch (err) {
    stepError = err?.message || String(err);
    recordDiagError('test5s', err);
  }

  const header = stepError
    ? `❌ 注册 5 秒测试通知抛错: ${stepError}`
    : `✅ 已注册 5 秒后原生通知 [id=${testId}] -> 计划触发 ${formatLocalDateTime(fireAt)}（请立即切回手机桌面等待 5 秒！）`;
  return await collectNotificationDiagnostics(header);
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
