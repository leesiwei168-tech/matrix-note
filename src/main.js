import './styles.css';
import { playReminderSound } from './audio.js';
import {
  isTauriEnv,
  normalizeJsonTargetPath,
  pickLocalFolderDialog,
  pickLocalJsonFileDialog,
  pickHookLocalFileDialog,
  readLocalJsonData,
  writeLocalJsonData,
  saveBackupWithDialog,
} from './localFs.js';
import {
  isCapacitorNative,
  getCapacitorPlatform,
  initNativeNotificationsOnBoot,
  checkNativeNotificationState,
  getCachedNotificationState,
  getMobileExactAlarmState,
  openMobileExactAlarmSettings,
  ensureNativeNotificationPermission,
  dispatchSystemNotification,
  syncMobileScheduledNotifications,
  collectNotificationDiagnostics,
  scheduleFiveSecondNativeTest,
  exportMobileJsonBackup,
  openHookWithTauri,
  setupGlobalShortcut,
  isGlobalShortcutActive,
  applyNativeMiniWindowMode,
  startNativeWindowDrag,
  minimizeNativeWindow,
} from './nativeDesktop.js';
import {
  supabase,
  isSupabaseConfigured,
  generateUuid,
  ensureUuid,
  matrixRowToTimeline,
  matrixRowToTask,
  matrixRowToSummary,
  getInitialSession,
  signInWithEmail,
  signUpWithEmail,
  signOutAccount,
  pullFullCloudState,
  pushAllLocalToCloud,
  upsertSingleCloudItem,
  upsertBatchCloudTasks,
  deleteSingleCloudItem,
  scheduleCloudSettingsUpsert,
  startRealtimeSubscription,
  teardownRealtimeSubscription,
  getRealtimeState,
} from './supabaseSync.js';

// ==================== CONSTANTS & DATE HELPERS ====================
const DATA_KEY = 'matrix_note_data_v3';
const SETTINGS_KEY = 'matrix_note_settings_v3';

const WEEKDAYS_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const ZONE_LABELS = {
  q1: 'Q1 马上干',
  q2: 'Q2 重点规划',
  q3: 'Q3 顺手解决',
  q4: 'Q4 有空再说',
  inbox: '草稿箱',
};

const MOOD_META = {
  efficient: { label: '🔥 高效推进', badgeCls: 'bg-teal-50 text-teal-700 border-teal-300' },
  steady: { label: '✨ 稳步达成', badgeCls: 'bg-sky-50 text-[#3b82f6] border-sky-300' },
  inspired: { label: '💡 灵感满满', badgeCls: 'bg-purple-50 text-purple-700 border-purple-300' },
  calm: { label: '🌿 平静充实', badgeCls: 'bg-emerald-50 text-emerald-700 border-emerald-300' },
  tired: { label: '😮‍💨 略感疲惫', badgeCls: 'bg-amber-50 text-amber-700 border-amber-300' },
};

function formatDateYMD(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getTodayDateStr() {
  return formatDateYMD(new Date());
}

function parseLocalDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return new Date();
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addDaysStr(baseDateStr, deltaDays) {
  const d = parseLocalDate(baseDateStr);
  d.setDate(d.getDate() + deltaDays);
  return formatDateYMD(d);
}

function describeDateHuman(dateStr) {
  const todayStr = getTodayDateStr();
  const target = parseLocalDate(dateStr);
  const today = parseLocalDate(todayStr);
  const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);
  const weekday = WEEKDAYS_CN[target.getDay()];
  const mmdd = dateStr.slice(5).replace('-', '/');

  let rel = dateStr;
  if (diffDays === 0) rel = '今天';
  else if (diffDays === 1) rel = '明天';
  else if (diffDays === 2) rel = '后天';
  else if (diffDays === -1) rel = '昨天';
  else if (diffDays === -2) rel = '前天';
  else if (diffDays > 2) rel = `${diffDays}天后`;
  else if (diffDays < -2) rel = `${Math.abs(diffDays)}天前`;

  return { diffDays, weekday, rel, mmdd };
}

function buildDefaultData() {
  const today = getTodayDateStr();
  const tomorrow = addDaysStr(today, 1);
  return {
    timeline: [
      {
        id: generateUuid(),
        date: today,
        time: '10:00',
        title: '课题组周会 & 汇报实验进展',
        reminderMinutes: 10,
        notes: '重点同步上周合成产率优化结果，确认下一阶段表征测试排期。',
        checklist: [
          { id: 'c1', text: '整理 PPT 第 3-5 页数据图', done: true },
          { id: 'c2', text: '核对核磁谱图归属', done: false },
        ],
        hooks: [
          { id: 'h1', type: 'web', label: '腾讯会议', target: 'https://meeting.tencent.com' },
          { id: 'h2', type: 'local', label: '汇报PPT', target: 'D:\\Research\\Weekly_Report.pptx' },
        ],
        notifiedDate: '',
      },
      {
        id: generateUuid(),
        date: today,
        time: '15:30',
        title: '查收导师邮件并回复审稿意见',
        reminderMinutes: 5,
        notes: '注意附上修改后的 Supporting Information 链接。',
        checklist: [],
        hooks: [{ id: 'h3', type: 'scheme', label: '打开邮箱', target: 'mailto:' }],
        notifiedDate: '',
      },
      {
        id: generateUuid(),
        date: tomorrow,
        time: '09:30',
        title: '红外光谱上机测试（提前规划示例）',
        reminderMinutes: 10,
        notes: '记得提前 15 分钟去干燥皿取样。',
        checklist: [],
        hooks: [],
        notifiedDate: '',
      },
    ],
    tasks: [
      {
        id: generateUuid(),
        date: today,
        zone: 'q1',
        title: '完成综述初稿第三节润色',
        done: false,
        notes: '补充 2025 年最新两篇 JACS 文献对比。',
        checklist: [
          { id: 'c3', text: '核对参考文献编号', done: true },
          { id: 'c4', text: '检查机理图箭头规范', done: false },
        ],
        hooks: [{ id: 'h4', type: 'web', label: 'Google Scholar', target: 'https://scholar.google.com' }],
      },
      {
        id: generateUuid(),
        date: today,
        zone: 'q1',
        title: '预约明天上午的红外光谱测试',
        done: false,
        notes: '样品已干燥完毕，放干燥皿第二层。',
        checklist: [],
        hooks: [],
      },
      {
        id: generateUuid(),
        date: today,
        zone: 'q2',
        title: '整理本月阅读的文献笔记到 Obsidian',
        done: false,
        notes: '按反应类型建立双链索引，方便后续写毕业论文调用。',
        checklist: [],
        hooks: [{ id: 'h5', type: 'scheme', label: 'Obsidian', target: 'obsidian://open' }],
      },
      {
        id: generateUuid(),
        date: today,
        zone: 'q3',
        title: '回复快递驿站取件 & 买实验室耗材',
        done: false,
        notes: '记得顺手带两盒丁腈手套。',
        checklist: [],
        hooks: [],
      },
      {
        id: generateUuid(),
        date: today,
        zone: 'q4',
        title: '挑一个好看的桌面壁纸配便利贴',
        done: false,
        notes: '',
        checklist: [],
        hooks: [],
      },
      {
        id: generateUuid(),
        date: 'any',
        zone: 'inbox',
        title: '按住我可直接拖进任意日期的四个象限排期！',
        done: false,
        notes: '也可以点击卡片下方的 Q1~Q4 按钮一键分发到当前规划日期。',
        checklist: [],
        hooks: [{ id: 'h6', type: 'web', label: 'Tauri 文档', target: 'https://v2.tauri.app' }],
      },
    ],
    summaries: [],
  };
}

const DEFAULT_SETTINGS = {
  mode: 'cloud',
  localPath: '',
  soundType: 'chime',
  volume: 75,
  defaultReminder: 5,
  customAudioName: '',
  customAudioData: '',
};

function normalizeDataShape(raw) {
  const today = getTodayDateStr();

  const timeline = Array.isArray(raw?.timeline)
    ? raw.timeline.map((item) => ({
        id: ensureUuid(item.id),
        date: /^\d{4}-\d{2}-\d{2}$/.test(item.date || '') ? item.date : today,
        time: item.time || '10:00',
        title: item.title || '',
        reminderMinutes: Number(item.reminderMinutes ?? 5),
        notes: item.notes || '',
        checklist: Array.isArray(item.checklist) ? item.checklist : [],
        hooks: Array.isArray(item.hooks) ? item.hooks : [],
        notifiedDate: item.notifiedDate || (item.notifiedToday ? today : ''),
      }))
    : [];

  const tasks = Array.isArray(raw?.tasks)
    ? raw.tasks.map((task) => {
        const zone = ['q1', 'q2', 'q3', 'q4', 'inbox'].includes(task.zone) ? task.zone : 'inbox';
        let date = task.date;
        if (date !== 'any' && !/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
          date = zone === 'inbox' ? 'any' : today;
        }
        return {
          id: ensureUuid(task.id),
          date,
          zone,
          title: task.title || '',
          done: Boolean(task.done),
          notes: task.notes || '',
          checklist: Array.isArray(task.checklist) ? task.checklist : [],
          hooks: Array.isArray(task.hooks) ? task.hooks : [],
        };
      })
    : [];

  const summariesMap = new Map();
  if (Array.isArray(raw?.summaries)) {
    raw.summaries.forEach((s) => {
      if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s.date || '')) return;
      summariesMap.set(s.date, {
        id: ensureUuid(s.id),
        date: s.date,
        mood: MOOD_META[s.mood] ? s.mood : 'steady',
        content: String(s.content || ''),
        nextFocus: String(s.nextFocus || ''),
        updatedAt: s.updatedAt || new Date().toISOString(),
      });
    });
  }

  return {
    timeline,
    tasks,
    summaries: Array.from(summariesMap.values()),
  };
}

// ==================== APP STATE ====================
let activeDate = getTodayDateStr();
let appData = loadDataCache();
let appSettings = loadSettingsCache();
let sessionCustomAudioUrl = '';
let isMiniMode = false;
let lastMiniToggleTs = 0;
let draggedTaskId = null;

// Daily Summary Editor State
let activeSummaryMood = 'steady';
let summaryAutoSaveTimer = null;

// Auth & Cloud State
let currentUser = null;
let authTabMode = 'signin';
let isCloudSyncing = false;
let lastLocalFsWriteTime = '';

// Modal editing state
let editingType = null;
let editingId = null;
let draftChecklist = [];
let draftHooks = [];

// ==================== LOCAL CACHE & DUAL-MODE PERSISTENCE ====================
function loadDataCache() {
  try {
    const raw = localStorage.getItem(DATA_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.timeline) && Array.isArray(parsed.tasks)) {
        const normalized = normalizeDataShape(parsed);
        localStorage.setItem(DATA_KEY, JSON.stringify(normalized));
        return normalized;
      }
    }
  } catch (_e) {}
  const initial = buildDefaultData();
  try {
    localStorage.setItem(DATA_KEY, JSON.stringify(initial));
  } catch (_e) {}
  return initial;
}

function saveDataCacheOnly() {
  try {
    localStorage.setItem(DATA_KEY, JSON.stringify(appData));
  } catch (_e) {}
  if (isCapacitorNative()) {
    syncMobileScheduledNotifications(appData.timeline);
  }
}

function loadSettingsCache() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch (_e) {}
  return { ...DEFAULT_SETTINGS };
}

function saveSettingsCacheOnly() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(appSettings));
  } catch (_e) {
    const lite = { ...appSettings, customAudioData: '' };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(lite));
    } catch (_err) {}
  }
}

async function flushLocalJsonIfNeeded({ silent = true } = {}) {
  if (appSettings.mode !== 'local' || !appSettings.localPath) return;
  if (!isTauriEnv()) return;
  try {
    const resolvedPath = await writeLocalJsonData(appSettings.localPath, {
      version: 4,
      updatedAt: new Date().toISOString(),
      data: appData,
      settings: { ...appSettings, customAudioData: '' },
    });
    if (resolvedPath && resolvedPath !== appSettings.localPath) {
      appSettings.localPath = resolvedPath;
      saveSettingsCacheOnly();
    }
    const now = new Date();
    lastLocalFsWriteTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    updateLocalFsStatusBanner();
    if (!silent) {
      showToast(`📁 已写入本地文件：${appSettings.localPath}`);
    }
  } catch (err) {
    showToast(`⚠️ 本地文件写入失败：${err.message || err}`);
  }
}

function persistItemMutation(kind, item) {
  saveDataCacheOnly();
  if (appSettings.mode === 'local') {
    flushLocalJsonIfNeeded({ silent: true });
  } else if (appSettings.mode === 'cloud' && currentUser) {
    upsertSingleCloudItem(currentUser.id, kind, item).catch((err) => {
      showToast(`☁️ 云同步保存失败：${err.message || err}`);
    });
  }
}

function persistBatchTasksMutation(tasks) {
  saveDataCacheOnly();
  if (appSettings.mode === 'local') {
    flushLocalJsonIfNeeded({ silent: true });
  } else if (appSettings.mode === 'cloud' && currentUser) {
    upsertBatchCloudTasks(currentUser.id, tasks).catch((err) => {
      showToast(`☁️ 批量同步失败：${err.message || err}`);
    });
  }
}

function persistItemDeletion(itemId) {
  saveDataCacheOnly();
  if (appSettings.mode === 'local') {
    flushLocalJsonIfNeeded({ silent: true });
  } else if (appSettings.mode === 'cloud' && currentUser) {
    deleteSingleCloudItem(currentUser.id, itemId).catch((err) => {
      showToast(`☁️ 云端删除失败：${err.message || err}`);
    });
  }
}

function persistSettingsMutation({ syncCloud = true } = {}) {
  saveSettingsCacheOnly();
  if (appSettings.mode === 'local') {
    flushLocalJsonIfNeeded({ silent: true });
  } else if (syncCloud && appSettings.mode === 'cloud' && currentUser) {
    scheduleCloudSettingsUpsert(currentUser.id, appSettings, (err) => {
      showToast(`☁️ 设置同步失败：${err.message || err}`);
    });
  }
}

// ==================== UTILITIES & DATE QUERIES ====================
function escapeHTML(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function generateShortId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function getTimelineForDate(dateStr) {
  return appData.timeline
    .filter((it) => (it.date || getTodayDateStr()) === dateStr)
    .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
}

function isTaskVisibleOnDate(task, dateStr) {
  if (task.zone === 'inbox') {
    return !task.date || task.date === 'any' || task.date === dateStr;
  }
  return task.date === 'any' || task.date === dateStr;
}

function getDateExecutionStats(dateStr) {
  const schedules = getTimelineForDate(dateStr);
  const quadTasks = appData.tasks.filter(
    (t) => t.zone !== 'inbox' && (t.date === dateStr || t.date === 'any')
  );
  const doneTasks = quadTasks.filter((t) => t.done);
  return {
    scheduleCount: schedules.length,
    totalTasks: quadTasks.length,
    doneTasks: doneTasks.length,
    schedules,
    completedTasksList: doneTasks,
  };
}

function getOverdueUnfinishedTasks() {
  const today = getTodayDateStr();
  return appData.tasks.filter(
    (t) => t.zone !== 'inbox' && t.date && t.date !== 'any' && t.date < today && !t.done
  );
}

// ==================== MULTI-DATE NAVIGATION ====================
function setActiveDate(nextDateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDateStr || '')) return;
  if (summaryAutoSaveTimer) {
    clearTimeout(summaryAutoSaveTimer);
    summaryAutoSaveTimer = null;
    commitSummaryFromEditor({ silent: true });
  }
  activeDate = nextDateStr;
  loadSummaryIntoEditor(activeDate);
  renderAll();
}

function shiftActiveDate(deltaDays) {
  setActiveDate(addDaysStr(activeDate, deltaDays));
}

function jumpRelativeDay(offsetFromToday) {
  setActiveDate(addDaysStr(getTodayDateStr(), offsetFromToday));
}

function rolloverOverdueTasksToToday() {
  const today = getTodayDateStr();
  const overdue = getOverdueUnfinishedTasks();
  if (overdue.length === 0) return;
  overdue.forEach((t) => {
    t.date = today;
  });
  persistBatchTasksMutation(overdue);
  activeDate = today;
  renderAll();
  showToast(`⏳ 已将 ${overdue.length} 项历史未完成任务顺延至今天`);
}

function scrollToDailySummary() {
  if (window.innerWidth < 1024) {
    switchMobileTab('summary');
  }
  const sec = document.getElementById('dailySummarySection');
  if (sec) {
    sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => {
      const ta = document.getElementById('summaryContentInput');
      if (ta) ta.focus();
    }, 280);
  }
}

function switchMobileTab(tab) {
  const valid = ['matrix', 'timeline', 'summary'].includes(tab) ? tab : 'matrix';
  document.body.dataset.mobileTab = valid;
  renderMobileTabUI();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderMobileTabUI() {
  const current = document.body.dataset.mobileTab || 'matrix';
  const map = {
    matrix: 'mobTabBtnMatrix',
    timeline: 'mobTabBtnTimeline',
    summary: 'mobTabBtnSummary',
  };
  Object.entries(map).forEach(([tabKey, btnId]) => {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    const active = tabKey === current;
    btn.className = active
      ? 'py-2 px-2 rounded-sm text-xs font-extrabold flex items-center justify-center gap-1 border-[1.5px] border-[#1e293b] bg-[#1e293b] text-white transition'
      : 'py-2 px-2 rounded-sm text-xs font-bold flex items-center justify-center gap-1 border border-slate-300 bg-slate-50 text-[#1e293b] transition';
  });

  const mobBadge = document.getElementById('mobTimelineBadge');
  if (mobBadge) {
    const scheduleCount = getTimelineForDate(activeDate).length;
    const inboxCount = appData.tasks.filter((t) => t.zone === 'inbox' && isTaskVisibleOnDate(t, activeDate)).length;
    mobBadge.textContent = String(scheduleCount + inboxCount);
  }
}

// ==================== RENDER FUNCTIONS ====================
function renderAll() {
  renderDatePlanningBar();
  renderTimeline();
  renderZones();
  renderMiniSticky();
  renderDailySummaryHeaderAndCounts();
  renderMobileTabUI();
  updateSyncAndAuthUI();
  updateNotifBadgeUI();
}

function renderDatePlanningBar() {
  const today = getTodayDateStr();
  const tomorrow = addDaysStr(today, 1);
  const dayAfter = addDaysStr(today, 2);

  const picker = document.getElementById('activeDatePicker');
  if (picker && picker.value !== activeDate) {
    picker.value = activeDate;
  }

  const info = describeDateHuman(activeDate);
  const humanBadge = document.getElementById('activeDateHumanBadge');
  if (humanBadge) {
    humanBadge.textContent = `${info.rel} · ${info.weekday}`;
    humanBadge.className =
      info.diffDays === 0
        ? 'px-1.5 py-0.5 text-[11px] font-extrabold bg-[#3b82f6] text-white rounded-sm'
        : info.diffDays > 0
        ? 'px-1.5 py-0.5 text-[11px] font-extrabold bg-purple-600 text-white rounded-sm'
        : 'px-1.5 py-0.5 text-[11px] font-extrabold bg-slate-700 text-white rounded-sm';
  }

  const timelineTitle = document.getElementById('timelineBoxTitle');
  if (timelineTitle) {
    if (info.diffDays === 0) timelineTitle.textContent = '今日时间轴';
    else if (info.diffDays === 1) timelineTitle.textContent = '明日时间轴';
    else if (info.diffDays === 2) timelineTitle.textContent = '后天时间轴';
    else timelineTitle.textContent = `${info.mmdd} 时间轴`;
  }

  const styleQuickBtn = (id, targetDate) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    const isActive = activeDate === targetDate;
    btn.className = isActive
      ? 'px-2.5 py-1 text-xs font-extrabold bg-[#1e293b] text-white border border-[#1e293b] rounded-sm transition'
      : 'px-2.5 py-1 text-xs font-bold bg-white text-[#1e293b] border border-[#1e293b] hover:bg-sky-50 rounded-sm transition';
  };
  styleQuickBtn('btnQuickToday', today);
  styleQuickBtn('btnQuickTomorrow', tomorrow);
  styleQuickBtn('btnQuickDayAfter', dayAfter);

  const stats = getDateExecutionStats(activeDate);
  const statsTextEl = document.getElementById('activeDateStatsText');
  if (statsTextEl) {
    statsTextEl.textContent = `日程 ${stats.scheduleCount} 项 · 四象限完成 ${stats.doneTasks}/${stats.totalTasks}`;
  }

  const rolloverBtn = document.getElementById('btnRolloverOverdue');
  if (rolloverBtn) {
    const overdueCount = activeDate === today ? getOverdueUnfinishedTasks().length : 0;
    if (overdueCount > 0) {
      rolloverBtn.textContent = `⏳ 顺延历史未完成 (${overdueCount}) 到今天`;
      rolloverBtn.classList.remove('hidden');
    } else {
      rolloverBtn.classList.add('hidden');
    }
  }
}

function renderHookBadgesHTML(hooks) {
  if (!hooks || hooks.length === 0) return '';
  return hooks
    .map((h) => {
      const icon = h.type === 'web' ? '🌐' : h.type === 'scheme' ? '⚡' : '💻';
      const colorCls =
        h.type === 'local'
          ? 'bg-slate-100 text-slate-700 border-slate-400 hover:bg-slate-200'
          : 'bg-sky-50 text-[#3b82f6] border-[#3b82f6] hover:bg-sky-100';
      const encodedType = encodeURIComponent(h.type || 'web');
      const encodedTarget = encodeURIComponent(h.target || '');
      const encodedLabel = encodeURIComponent(h.label || '');
      return `
        <button
          type="button"
          draggable="false"
          onclick="event.stopPropagation(); triggerHookEncoded('${encodedType}', '${encodedTarget}', '${encodedLabel}')"
          class="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold border rounded-sm transition ${colorCls}"
          title="${escapeHTML(h.target)}"
        >
          <span>${icon}</span>
          <span class="max-w-[88px] truncate">${escapeHTML(h.label || '跳转')}</span>
          <span>↗</span>
        </button>
      `;
    })
    .join('');
}

function renderMetaIndicatorsHTML(item, isTask = false) {
  let html = '';
  if (isTask && item.zone !== 'inbox' && item.date === 'any') {
    html += `<span class="px-1 py-0.2 text-[9px] font-bold bg-sky-50 text-[#3b82f6] border border-sky-200 rounded-sm" title="常驻跨日任务">常驻</span>`;
  }
  if (item.notes && item.notes.trim()) {
    html += `<span class="text-[10px] text-slate-500" title="有备注">📝</span>`;
  }
  if (item.checklist && item.checklist.length > 0) {
    const doneCount = item.checklist.filter((c) => c.done).length;
    html += `<span class="text-[10px] font-mono font-bold text-slate-500" title="子任务进度">☑ ${doneCount}/${item.checklist.length}</span>`;
  }
  return html;
}

function renderTimeline() {
  const container = document.getElementById('timelineList');
  if (!container) return;
  const sorted = getTimelineForDate(activeDate);
  const info = describeDateHuman(activeDate);

  if (sorted.length === 0) {
    container.innerHTML = `<div class="text-center py-6 text-xs text-slate-400">${escapeHTML(
      info.rel
    )}暂无固定日程<br/>点右上角 + 提前排一条吧</div>`;
    return;
  }

  container.innerHTML = sorted
    .map((item) => {
      const remBadge =
        item.reminderMinutes >= 0
          ? `<span class="text-[10px] font-bold text-amber-600" title="提前 ${item.reminderMinutes} 分钟提醒">🔔${
              item.reminderMinutes === 0 ? '准点' : item.reminderMinutes + 'm'
            }</span>`
          : '';
      return `
        <div
          onclick="openDetailModal('timeline', '${escapeHTML(item.id)}')"
          class="task-card p-2.5 rounded-sm cursor-pointer space-y-1.5"
        >
          <div class="flex items-center justify-between gap-1">
            <span class="px-1.5 py-0.5 text-[11px] font-mono font-extrabold bg-[#1e293b] text-white rounded-sm">${escapeHTML(
              item.time
            )}</span>
            <div class="flex items-center gap-1.5">
              ${remBadge}
              ${renderMetaIndicatorsHTML(item, false)}
            </div>
          </div>
          <div class="text-xs font-bold text-[#1e293b] leading-snug break-words">${escapeHTML(item.title)}</div>
          ${
            item.hooks && item.hooks.length
              ? `<div class="flex flex-wrap gap-1 pt-0.5">${renderHookBadgesHTML(item.hooks)}</div>`
              : ''
          }
        </div>
      `;
    })
    .join('');
}

function renderInboxQuickMoveHTML(taskId) {
  return `
    <div class="flex items-center gap-1 pt-1 border-t border-dashed border-slate-200">
      <span class="text-[9px] font-bold text-slate-400 mr-auto">排入当前日：</span>
      <button type="button" draggable="false" onclick="event.stopPropagation(); quickMoveTaskToZone('${escapeHTML(taskId)}', 'q1')" class="px-1.5 py-0.5 text-[9px] font-extrabold bg-teal-50 text-teal-700 border border-teal-300 rounded-sm hover:bg-teal-100">Q1</button>
      <button type="button" draggable="false" onclick="event.stopPropagation(); quickMoveTaskToZone('${escapeHTML(taskId)}', 'q2')" class="px-1.5 py-0.5 text-[9px] font-extrabold bg-purple-50 text-purple-700 border border-purple-300 rounded-sm hover:bg-purple-100">Q2</button>
      <button type="button" draggable="false" onclick="event.stopPropagation(); quickMoveTaskToZone('${escapeHTML(taskId)}', 'q3')" class="px-1.5 py-0.5 text-[9px] font-extrabold bg-pink-50 text-pink-700 border border-pink-300 rounded-sm hover:bg-pink-100">Q3</button>
      <button type="button" draggable="false" onclick="event.stopPropagation(); quickMoveTaskToZone('${escapeHTML(taskId)}', 'q4')" class="px-1.5 py-0.5 text-[9px] font-extrabold bg-amber-50 text-amber-700 border border-amber-300 rounded-sm hover:bg-amber-100">Q4</button>
    </div>
  `;
}

function renderMobileQuadMoveHTML(taskId, currentZone) {
  const opts = [
    { z: 'q1', label: 'Q1', cls: 'bg-teal-50 text-teal-700 border-teal-300' },
    { z: 'q2', label: 'Q2', cls: 'bg-purple-50 text-purple-700 border-purple-300' },
    { z: 'q3', label: 'Q3', cls: 'bg-pink-50 text-pink-700 border-pink-300' },
    { z: 'q4', label: 'Q4', cls: 'bg-amber-50 text-amber-700 border-amber-300' },
    { z: 'inbox', label: '草稿', cls: 'bg-slate-100 text-slate-600 border-slate-300' },
  ].filter((o) => o.z !== currentZone);

  return `
    <div class="flex lg:hidden items-center gap-1 pt-1 border-t border-dashed border-slate-100">
      <span class="text-[9px] font-bold text-slate-400 mr-auto">移至：</span>
      ${opts
        .map(
          (o) =>
            `<button type="button" draggable="false" onclick="event.stopPropagation(); quickMoveTaskToZone('${escapeHTML(
              taskId
            )}', '${o.z}')" class="px-1.5 py-0.5 text-[9px] font-extrabold border rounded-sm ${o.cls}">${o.label}</button>`
        )
        .join('')}
    </div>
  `;
}

function renderZones() {
  const zones = ['q1', 'q2', 'q3', 'q4', 'inbox'];
  zones.forEach((zone) => {
    const listEl = document.getElementById(`list-${zone}`);
    if (!listEl) return;
    const items = appData.tasks.filter((t) => t.zone === zone && isTaskVisibleOnDate(t, activeDate));

    if (items.length === 0 && zone === 'inbox') {
      listEl.innerHTML = `<div class="text-center py-6 text-[11px] text-slate-400 select-none">临时想到的事可先记在这儿<br/>随时拖入或点按排入象限</div>`;
      return;
    }

    listEl.innerHTML = items
      .map(
        (task) => `
        <div
          draggable="true"
          data-task-id="${escapeHTML(task.id)}"
          onclick="openDetailModal('task', '${escapeHTML(task.id)}')"
          class="task-card p-2.5 rounded-sm cursor-grab active:cursor-grabbing space-y-1.5 select-none ${
            task.done ? 'opacity-60' : ''
          }"
        >
          <div class="flex items-start gap-2">
            <input
              type="checkbox"
              draggable="false"
              ${task.done ? 'checked' : ''}
              onclick="event.stopPropagation(); toggleTaskDone('${escapeHTML(task.id)}')"
              class="mt-0.5 accent-[#3b82f6] cursor-pointer flex-shrink-0"
            />
            <div class="flex-1 min-w-0">
              <div class="text-xs font-bold text-[#1e293b] leading-snug break-words ${
                task.done ? 'line-through text-slate-400' : ''
              }">
                ${escapeHTML(task.title)}
              </div>
              <div class="flex flex-wrap items-center gap-1.5 mt-1">
                ${renderMetaIndicatorsHTML(task, true)}
                ${renderHookBadgesHTML(task.hooks)}
              </div>
            </div>
          </div>
          ${zone === 'inbox' ? renderInboxQuickMoveHTML(task.id) : renderMobileQuadMoveHTML(task.id, zone)}
        </div>
      `
      )
      .join('');
  });
}

function renderMiniSticky() {
  // Sticky note always focuses on TODAY's execution items
  const today = getTodayDateStr();
  const now = new Date();
  const nowStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const sortedToday = getTimelineForDate(today);
  const upcoming = sortedToday.find((t) => (t.time || '') >= nowStr) || sortedToday[0];

  const nextEl = document.getElementById('miniNextEvent');
  if (nextEl) {
    if (upcoming) {
      nextEl.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <span class="font-mono font-extrabold text-[#3b82f6]">${escapeHTML(upcoming.time)}</span>
          <span class="font-bold text-[#1e293b] truncate flex-1">${escapeHTML(upcoming.title)}</span>
        </div>
        ${
          upcoming.hooks && upcoming.hooks.length > 0
            ? `<div class="flex flex-wrap gap-1 mt-1.5">${renderHookBadgesHTML(upcoming.hooks)}</div>`
            : ''
        }
      `;
    } else {
      nextEl.innerHTML = `<span class="text-slate-400">今日暂无固定日程</span>`;
    }
  }

  const q1Tasks = appData.tasks
    .filter((t) => t.zone === 'q1' && !t.done && (t.date === today || t.date === 'any'))
    .slice(0, 3);
  const topEl = document.getElementById('miniTopTasks');
  if (topEl) {
    if (q1Tasks.length === 0) {
      topEl.innerHTML = `<div class="text-xs text-slate-400 py-1">今日第一象限已清空，干得漂亮！</div>`;
    } else {
      topEl.innerHTML = q1Tasks
        .map(
          (t) => `
          <div class="p-1.5 bg-slate-50 border border-slate-200 rounded-sm text-xs space-y-1">
            <div class="flex items-center gap-2">
              <input
                type="checkbox"
                onclick="toggleTaskDone('${escapeHTML(t.id)}')"
                class="accent-[#3b82f6] cursor-pointer flex-shrink-0"
              />
              <span class="font-bold text-[#1e293b] truncate flex-1" title="${escapeHTML(t.title)}">${escapeHTML(
                t.title
              )}</span>
            </div>
            ${
              t.hooks && t.hooks.length > 0
                ? `<div class="flex flex-wrap gap-1 pl-5">${renderHookBadgesHTML(t.hooks)}</div>`
                : ''
            }
          </div>
        `
        )
        .join('');
    }
  }
}

// ==================== DRAG & DROP (INBOX <-> QUADRANTS) ====================
function moveTaskToZone(taskId, targetZone) {
  const task = appData.tasks.find((t) => t.id === taskId);
  if (!task || !targetZone) return;

  const prevZone = task.zone;
  if (prevZone === targetZone && (targetZone === 'inbox' || task.date === activeDate)) return;

  task.zone = targetZone;
  if (targetZone === 'inbox') {
    // Moving back to Draft Inbox makes it cross-day floating again
    task.date = 'any';
  } else if (prevZone === 'inbox' || !task.date || task.date === 'any') {
    // Moving from Draft Inbox into a quadrant schedules it onto activeDate
    task.date = activeDate;
  }

  persistItemMutation('task', task);
  renderAll();

  if (prevZone === 'inbox' && targetZone !== 'inbox') {
    const info = describeDateHuman(activeDate);
    showToast(`📌 已排入 ${info.rel} (${activeDate}) · ${ZONE_LABELS[targetZone]}`);
  }
}

function quickMoveTaskToZone(taskId, targetZone) {
  moveTaskToZone(taskId, targetZone);
}

function setupDropZones() {
  // Delegated dragstart / dragend on task cards
  document.addEventListener('dragstart', (e) => {
    const card = e.target.closest?.('.task-card[data-task-id]');
    if (!card) return;
    const taskId = card.dataset.taskId;
    if (!taskId) return;
    draggedTaskId = taskId;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', taskId);
    }
    requestAnimationFrame(() => card.classList.add('dragging'));
  });

  document.addEventListener('dragend', (e) => {
    const card = e.target.closest?.('.task-card[data-task-id]');
    if (card) card.classList.remove('dragging');
    document.querySelectorAll('.drop-zone').forEach((z) => z.classList.remove('drag-over'));
    draggedTaskId = null;
  });

  document.querySelectorAll('.drop-zone').forEach((zoneEl) => {
    zoneEl.addEventListener('dragenter', (e) => {
      e.preventDefault();
      zoneEl.classList.add('drag-over');
    });

    zoneEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      zoneEl.classList.add('drag-over');
    });

    zoneEl.addEventListener('dragleave', (e) => {
      if (!zoneEl.contains(e.relatedTarget)) {
        zoneEl.classList.remove('drag-over');
      }
    });

    zoneEl.addEventListener('drop', (e) => {
      e.preventDefault();
      zoneEl.classList.remove('drag-over');
      const taskId = (e.dataTransfer && e.dataTransfer.getData('text/plain')) || draggedTaskId;
      const targetZone = zoneEl.dataset.zone;
      if (!taskId || !targetZone) return;
      moveTaskToZone(taskId, targetZone);
    });
  });
}

// ==================== TASK ACTIONS ====================
function toggleTaskDone(taskId) {
  const task = appData.tasks.find((t) => t.id === taskId);
  if (!task) return;
  task.done = !task.done;
  persistItemMutation('task', task);
  renderAll();
}

// ==================== DAILY SUMMARY & HISTORICAL ARCHIVE ====================
function findSummaryByDate(dateStr) {
  return appData.summaries.find((s) => s.date === dateStr) || null;
}

function renderMoodButtonsUI() {
  document.querySelectorAll('#summaryMoodBar button[data-mood]').forEach((btn) => {
    const mood = btn.dataset.mood;
    const isSelected = mood === activeSummaryMood;
    btn.className = isSelected
      ? 'px-2.5 py-1 rounded-sm border-[1.5px] border-[#1e293b] bg-[#1e293b] text-white font-extrabold transition'
      : 'px-2.5 py-1 rounded-sm border border-slate-300 bg-slate-50 text-slate-700 font-bold hover:bg-sky-50 transition';
  });
}

function loadSummaryIntoEditor(dateStr) {
  const existing = findSummaryByDate(dateStr);
  const contentInput = document.getElementById('summaryContentInput');
  const nextInput = document.getElementById('summaryNextFocusInput');
  const statusEl = document.getElementById('summarySaveStatus');
  const clearBtn = document.getElementById('btnClearSummary');

  if (existing) {
    activeSummaryMood = MOOD_META[existing.mood] ? existing.mood : 'steady';
    if (contentInput) contentInput.value = existing.content || '';
    if (nextInput) nextInput.value = existing.nextFocus || '';
    if (statusEl) {
      const timeLabel = existing.updatedAt ? new Date(existing.updatedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '';
      statusEl.textContent = timeLabel ? `✅ 已归档（更新于 ${timeLabel}）` : '✅ 已归档';
    }
    if (clearBtn) clearBtn.classList.remove('hidden');
  } else {
    activeSummaryMood = 'steady';
    if (contentInput) contentInput.value = '';
    if (nextInput) nextInput.value = '';
    if (statusEl) statusEl.textContent = '输入后自动保存归档';
    if (clearBtn) clearBtn.classList.add('hidden');
  }

  renderMoodButtonsUI();
}

function renderDailySummaryHeaderAndCounts() {
  const info = describeDateHuman(activeDate);
  const stats = getDateExecutionStats(activeDate);

  const dateBadge = document.getElementById('summarySectionDateBadge');
  if (dateBadge) {
    dateBadge.textContent = `${activeDate} (${info.rel} · ${info.weekday})`;
  }

  const statsBadge = document.getElementById('summarySectionStatsBadge');
  if (statsBadge) {
    const rate = stats.totalTasks > 0 ? Math.round((stats.doneTasks / stats.totalTasks) * 100) : 0;
    statsBadge.textContent = `当日日程 ${stats.scheduleCount} 项 · 任务完成 ${stats.doneTasks}/${stats.totalTasks} (${rate}%)`;
  }

  const archiveCount = appData.summaries.filter((s) => s.content.trim() || s.nextFocus.trim()).length;
  const countBadge1 = document.getElementById('summaryHistoryCountBadge');
  const countBadge2 = document.getElementById('headerSummaryCount');
  if (countBadge1) countBadge1.textContent = String(archiveCount);
  if (countBadge2) countBadge2.textContent = String(archiveCount);
}

function selectSummaryMood(mood) {
  if (!MOOD_META[mood]) return;
  activeSummaryMood = mood;
  renderMoodButtonsUI();
  const content = document.getElementById('summaryContentInput')?.value.trim() || '';
  const nextFocus = document.getElementById('summaryNextFocusInput')?.value.trim() || '';
  if (content || nextFocus || findSummaryByDate(activeDate)) {
    commitSummaryFromEditor({ silent: true });
  }
}

function onSummaryEditorInput() {
  const statusEl = document.getElementById('summarySaveStatus');
  if (statusEl) statusEl.textContent = '正在自动保存...';
  if (summaryAutoSaveTimer) clearTimeout(summaryAutoSaveTimer);
  summaryAutoSaveTimer = setTimeout(() => {
    summaryAutoSaveTimer = null;
    commitSummaryFromEditor({ silent: true });
  }, 550);
}

function commitSummaryFromEditor({ silent = true } = {}) {
  const content = (document.getElementById('summaryContentInput')?.value || '').trim();
  const nextFocus = (document.getElementById('summaryNextFocusInput')?.value || '').trim();
  const statusEl = document.getElementById('summarySaveStatus');
  const clearBtn = document.getElementById('btnClearSummary');

  const existingIdx = appData.summaries.findIndex((s) => s.date === activeDate);

  if (!content && !nextFocus) {
    if (existingIdx >= 0) {
      const removed = appData.summaries.splice(existingIdx, 1)[0];
      persistItemDeletion(removed.id);
    }
    if (statusEl) statusEl.textContent = '尚未填写该日总结';
    if (clearBtn) clearBtn.classList.add('hidden');
    renderDailySummaryHeaderAndCounts();
    return;
  }

  const nowIso = new Date().toISOString();
  let targetSummary;
  if (existingIdx >= 0) {
    targetSummary = appData.summaries[existingIdx];
    targetSummary.mood = activeSummaryMood;
    targetSummary.content = content;
    targetSummary.nextFocus = nextFocus;
    targetSummary.updatedAt = nowIso;
  } else {
    targetSummary = {
      id: generateUuid(),
      date: activeDate,
      mood: activeSummaryMood,
      content,
      nextFocus,
      updatedAt: nowIso,
    };
    appData.summaries.push(targetSummary);
  }

  persistItemMutation('summary', targetSummary);
  renderDailySummaryHeaderAndCounts();

  const timeStr = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  if (statusEl) statusEl.textContent = `✅ 已保存于 ${timeStr}`;
  if (clearBtn) clearBtn.classList.remove('hidden');
  if (!silent) {
    showToast(`📖 已归档 ${activeDate} 的每日总结`);
  }
}

function saveCurrentSummaryManual() {
  if (summaryAutoSaveTimer) {
    clearTimeout(summaryAutoSaveTimer);
    summaryAutoSaveTimer = null;
  }
  const content = (document.getElementById('summaryContentInput')?.value || '').trim();
  const nextFocus = (document.getElementById('summaryNextFocusInput')?.value || '').trim();
  if (!content && !nextFocus) {
    showToast('请先写下一点今日复盘或下一步重点再保存哦');
    return;
  }
  commitSummaryFromEditor({ silent: false });
}

function deleteActiveDateSummary() {
  const existingIdx = appData.summaries.findIndex((s) => s.date === activeDate);
  if (existingIdx >= 0) {
    const removed = appData.summaries.splice(existingIdx, 1)[0];
    persistItemDeletion(removed.id);
  }
  loadSummaryIntoEditor(activeDate);
  renderDailySummaryHeaderAndCounts();
  showToast(`已清空 ${activeDate} 的总结记录`);
}

function insertCompletedIntoSummary() {
  const stats = getDateExecutionStats(activeDate);
  const lines = [];

  if (stats.schedules.length > 0) {
    lines.push('【固定日程】');
    stats.schedules.forEach((s) => {
      lines.push(`- ${s.time} ${s.title}`);
    });
  }

  if (stats.completedTasksList.length > 0) {
    lines.push('【已完成任务】');
    stats.completedTasksList.forEach((t) => {
      lines.push(`- [${(t.zone || '').toUpperCase()}] ${t.title}`);
    });
  }

  if (lines.length === 0) {
    showToast('当前日期还没有已勾选完成的任务或固定日程');
    return;
  }

  const ta = document.getElementById('summaryContentInput');
  const existing = ta.value.trim();
  const block = lines.join('\n');
  ta.value = existing ? `${existing}\n\n${block}` : block;
  commitSummaryFromEditor({ silent: false });
}

function openSummaryHistoryModal() {
  if (summaryAutoSaveTimer) {
    clearTimeout(summaryAutoSaveTimer);
    summaryAutoSaveTimer = null;
    commitSummaryFromEditor({ silent: true });
  }
  document.getElementById('summarySearchInput').value = '';
  document.getElementById('summaryMoodFilter').value = 'all';
  renderSummaryHistoryList();
  document.getElementById('summaryHistoryModal').classList.remove('hidden');
}

function closeSummaryHistoryModal() {
  document.getElementById('summaryHistoryModal').classList.add('hidden');
}

function renderSummaryHistoryList() {
  const container = document.getElementById('summaryHistoryList');
  if (!container) return;

  const query = (document.getElementById('summarySearchInput')?.value || '').trim().toLowerCase();
  const moodFilter = document.getElementById('summaryMoodFilter')?.value || 'all';

  const validSummaries = appData.summaries
    .filter((s) => s.content.trim() || s.nextFocus.trim())
    .sort((a, b) => b.date.localeCompare(a.date));

  const filtered = validSummaries.filter((s) => {
    if (moodFilter !== 'all' && s.mood !== moodFilter) return false;
    if (!query) return true;
    return (
      s.date.toLowerCase().includes(query) ||
      s.content.toLowerCase().includes(query) ||
      (s.nextFocus || '').toLowerCase().includes(query)
    );
  });

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="text-center py-12 text-slate-400 space-y-1">
        <div class="text-2xl">📖</div>
        <div class="font-bold">${validSummaries.length === 0 ? '还没有保存过每日总结归档' : '没有找到匹配筛选条件的历史总结'}</div>
        <div class="text-[11px]">在主面板底部的「每日总结与复盘」填写内容后，会自动永久保存在这里供随时回顾。</div>
      </div>
    `;
    return;
  }

  container.innerHTML = filtered
    .map((s) => {
      const info = describeDateHuman(s.date);
      const moodInfo = MOOD_META[s.mood] || MOOD_META.steady;
      const dayStats = getDateExecutionStats(s.date);

      return `
        <div class="neo-box-sm rounded-sm p-4 bg-white space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="px-2 py-0.5 font-mono text-xs font-extrabold bg-[#1e293b] text-white rounded-sm">
                ${escapeHTML(s.date)} · ${escapeHTML(info.weekday)}
              </span>
              <span class="text-[11px] font-bold text-slate-500">(${escapeHTML(info.rel)})</span>
              <span class="px-2 py-0.5 text-[11px] font-extrabold border rounded-sm ${moodInfo.badgeCls}">
                ${moodInfo.label}
              </span>
              <span class="text-[11px] font-semibold text-slate-400">
                日程 ${dayStats.scheduleCount} · 完成 ${dayStats.doneTasks}/${dayStats.totalTasks}
              </span>
            </div>

            <div class="flex items-center gap-1.5">
              <button
                type="button"
                onclick="jumpToSummaryDate('${escapeHTML(s.date)}')"
                class="neo-btn px-2.5 py-1 rounded-sm text-[11px] font-extrabold text-[#3b82f6]"
              >📅 查看该日完整面板</button>
              <button
                type="button"
                onclick="deleteHistorySummaryById('${escapeHTML(s.id)}')"
                class="px-2 py-1 text-[11px] font-bold text-rose-600 border border-rose-200 bg-rose-50 rounded-sm hover:bg-rose-100"
                title="删除该篇总结"
              >🗑</button>
            </div>
          </div>

          ${
            s.content
              ? `<div class="text-xs text-[#1e293b] leading-relaxed whitespace-pre-wrap break-words">${escapeHTML(
                  s.content
                )}</div>`
              : ''
          }

          ${
            s.nextFocus
              ? `<div class="p-2 bg-sky-50/60 border border-sky-200 rounded-sm text-xs">
                  <span class="font-extrabold text-[#3b82f6]">🎯 下一步重点：</span>
                  <span class="font-semibold text-[#1e293b] whitespace-pre-wrap break-words">${escapeHTML(
                    s.nextFocus
                  )}</span>
                </div>`
              : ''
          }
        </div>
      `;
    })
    .join('');
}

function jumpToSummaryDate(dateStr) {
  closeSummaryHistoryModal();
  setActiveDate(dateStr);
  if (window.innerWidth < 1024) {
    switchMobileTab('summary');
  }
  showToast(`📅 已切换至 ${dateStr} 的规划与总结面板`);
}

function deleteHistorySummaryById(summaryId) {
  const idx = appData.summaries.findIndex((s) => s.id === summaryId);
  if (idx < 0) return;
  const removed = appData.summaries.splice(idx, 1)[0];
  persistItemDeletion(removed.id);
  if (removed.date === activeDate) {
    loadSummaryIntoEditor(activeDate);
  }
  renderDailySummaryHeaderAndCounts();
  renderSummaryHistoryList();
  showToast(`已删除 ${removed.date} 的历史总结`);
}

// ==================== HOOK EXECUTION (@tauri-apps/plugin-opener) ====================
function triggerHookEncoded(encodedType, encodedTarget, encodedLabel) {
  const type = decodeURIComponent(encodedType || 'web');
  const target = decodeURIComponent(encodedTarget || '');
  const label = decodeURIComponent(encodedLabel || '');
  triggerHook(type, target, label);
}

async function triggerHook(type, target, label) {
  if (!target) return;
  try {
    await openHookWithTauri(type, target);
    if (type === 'scheme') {
      showToast(`⚡ 已唤起协议：${label || target}`);
    } else if (type === 'local') {
      showToast(`💻 已打开本地目标：${label || target}`);
    }
  } catch (err) {
    showToast(`⚠️ 打开失败：${err.message || err}`);
  }
}

async function browseHookLocalPath() {
  try {
    const picked = await pickHookLocalFileDialog();
    if (!picked) return;
    const targetInput = document.getElementById('newHookTarget');
    const labelInput = document.getElementById('newHookLabel');
    targetInput.value = picked;
    if (!labelInput.value.trim()) {
      const base = picked.split(/[\\/]/).pop() || '';
      labelInput.value = base.replace(/\.[^.]+$/, '') || base;
    }
  } catch (err) {
    showToast(`选择文件失败：${err.message || err}`);
  }
}

// ==================== DETAIL MODAL ====================
function onCrossDayToggle() {
  const isCross = document.getElementById('fieldCrossDay').checked;
  const dateInput = document.getElementById('fieldDate');
  dateInput.disabled = isCross;
  dateInput.classList.toggle('opacity-50', isCross);
}

function onFieldZoneChange() {
  const zone = document.getElementById('fieldZone').value;
  const crossCheckbox = document.getElementById('fieldCrossDay');
  if (zone === 'inbox') {
    crossCheckbox.checked = true;
  } else if (!editingId) {
    crossCheckbox.checked = false;
  }
  onCrossDayToggle();
}

function openDetailModal(type, id, defaultZone = 'q1') {
  editingType = type;
  editingId = id;

  const titleEl = document.getElementById('detailModalTitle');
  const timelineRow = document.getElementById('timelineFieldsRow');
  const taskZoneRow = document.getElementById('taskZoneRow');
  const crossDayWrap = document.getElementById('crossDayToggleWrap');
  const crossCheckbox = document.getElementById('fieldCrossDay');
  const dateInput = document.getElementById('fieldDate');
  const deleteBtn = document.getElementById('btnDeleteDetail');

  if (type === 'timeline') {
    timelineRow.classList.remove('hidden');
    timelineRow.classList.add('grid');
    taskZoneRow.classList.add('hidden');
    crossDayWrap.classList.add('hidden');
    crossDayWrap.classList.remove('flex');
    crossCheckbox.checked = false;
    dateInput.disabled = false;
    dateInput.classList.remove('opacity-50');

    if (id) {
      const item = appData.timeline.find((t) => t.id === id);
      if (!item) return;
      titleEl.textContent = '编辑固定日程';
      document.getElementById('fieldTitle').value = item.title || '';
      dateInput.value = item.date || activeDate;
      document.getElementById('fieldTime').value = item.time || '10:00';
      document.getElementById('fieldReminder').value = String(item.reminderMinutes ?? 5);
      document.getElementById('fieldNotes').value = item.notes || '';
      draftChecklist = JSON.parse(JSON.stringify(item.checklist || []));
      draftHooks = JSON.parse(JSON.stringify(item.hooks || []));
      deleteBtn.classList.remove('hidden');
    } else {
      titleEl.textContent = '新建固定日程（支持提前排期）';
      document.getElementById('fieldTitle').value = '';
      dateInput.value = activeDate;
      document.getElementById('fieldTime').value = '10:00';
      document.getElementById('fieldReminder').value = String(appSettings.defaultReminder ?? 5);
      document.getElementById('fieldNotes').value = '';
      draftChecklist = [];
      draftHooks = [];
      deleteBtn.classList.add('hidden');
    }
  } else {
    timelineRow.classList.add('hidden');
    timelineRow.classList.remove('grid');
    taskZoneRow.classList.remove('hidden');
    crossDayWrap.classList.remove('hidden');
    crossDayWrap.classList.add('flex');

    if (id) {
      const task = appData.tasks.find((t) => t.id === id);
      if (!task) return;
      titleEl.textContent = '编辑任务详情';
      document.getElementById('fieldTitle').value = task.title || '';
      document.getElementById('fieldZone').value = task.zone || 'q1';
      const isAny = task.date === 'any';
      crossCheckbox.checked = isAny;
      dateInput.value = isAny ? activeDate : task.date || activeDate;
      onCrossDayToggle();
      document.getElementById('fieldNotes').value = task.notes || '';
      draftChecklist = JSON.parse(JSON.stringify(task.checklist || []));
      draftHooks = JSON.parse(JSON.stringify(task.hooks || []));
      deleteBtn.classList.remove('hidden');
    } else {
      titleEl.textContent = '新建四象限任务（支持提前排期）';
      document.getElementById('fieldTitle').value = '';
      document.getElementById('fieldZone').value = defaultZone;
      dateInput.value = activeDate;
      crossCheckbox.checked = defaultZone === 'inbox';
      onCrossDayToggle();
      document.getElementById('fieldNotes').value = '';
      draftChecklist = [];
      draftHooks = [];
      deleteBtn.classList.add('hidden');
    }
  }

  document.getElementById('newSubtaskInput').value = '';
  document.getElementById('newHookLabel').value = '';
  document.getElementById('newHookTarget').value = '';
  document.getElementById('newHookType').value = 'web';
  onHookTypeChange();
  renderDraftChecklist();
  renderDraftHooks();

  document.getElementById('detailModal').classList.remove('hidden');
  setTimeout(() => document.getElementById('fieldTitle').focus(), 40);
}

function closeDetailModal() {
  document.getElementById('detailModal').classList.add('hidden');
}

function renderDraftChecklist() {
  const container = document.getElementById('draftChecklistContainer');
  if (draftChecklist.length === 0) {
    container.innerHTML = `<div class="text-[11px] text-slate-400">暂无子任务</div>`;
    return;
  }
  container.innerHTML = draftChecklist
    .map(
      (c, idx) => `
      <div class="flex items-center gap-2 bg-white px-2 py-1 border border-slate-200 rounded-sm">
        <input type="checkbox" ${c.done ? 'checked' : ''} onchange="toggleDraftSubtask(${idx})" class="accent-[#3b82f6] cursor-pointer" />
        <span class="flex-1 text-xs ${c.done ? 'line-through text-slate-400' : 'text-[#1e293b]'}">${escapeHTML(c.text)}</span>
        <button type="button" onclick="removeDraftSubtask(${idx})" class="text-slate-400 hover:text-rose-600 font-bold px-1">&times;</button>
      </div>
    `
    )
    .join('');
}

function addDraftSubtask() {
  const input = document.getElementById('newSubtaskInput');
  const text = input.value.trim();
  if (!text) return;
  draftChecklist.push({ id: generateShortId('sub'), text, done: false });
  input.value = '';
  renderDraftChecklist();
}

function toggleDraftSubtask(idx) {
  if (!draftChecklist[idx]) return;
  draftChecklist[idx].done = !draftChecklist[idx].done;
  renderDraftChecklist();
}

function removeDraftSubtask(idx) {
  draftChecklist.splice(idx, 1);
  renderDraftChecklist();
}

function onHookTypeChange() {
  const type = document.getElementById('newHookType').value;
  const chips = document.getElementById('schemeQuickChips');
  const targetInput = document.getElementById('newHookTarget');
  const browseBtn = document.getElementById('btnBrowseHookFile');

  if (type === 'scheme') {
    chips.classList.remove('hidden');
    chips.classList.add('flex');
    browseBtn.classList.add('hidden');
    targetInput.placeholder = '例如：obsidian://open 或 mailto:';
  } else if (type === 'local') {
    chips.classList.add('hidden');
    chips.classList.remove('flex');
    if (isTauriEnv()) {
      browseBtn.classList.remove('hidden');
    }
    targetInput.placeholder = '例如：D:\\Documents\\Paper.pdf 或 C:\\Tools\\App.exe';
  } else {
    chips.classList.add('hidden');
    chips.classList.remove('flex');
    browseBtn.classList.add('hidden');
    targetInput.placeholder = '例如：https://mail.google.com';
  }
}

function fillScheme(scheme, label) {
  document.getElementById('newHookTarget').value = scheme;
  if (!document.getElementById('newHookLabel').value.trim()) {
    document.getElementById('newHookLabel').value = label;
  }
}

function renderDraftHooks() {
  const container = document.getElementById('draftHooksContainer');
  if (draftHooks.length === 0) {
    container.innerHTML = `<div class="text-[11px] text-slate-400">尚未挂载传送门</div>`;
    return;
  }
  container.innerHTML = draftHooks
    .map((h, idx) => {
      const icon = h.type === 'web' ? '🌐' : h.type === 'scheme' ? '⚡' : '💻';
      return `
        <div class="flex items-center justify-between gap-2 bg-white px-2.5 py-1.5 border border-slate-200 rounded-sm">
          <div class="min-w-0 flex-1">
            <span class="font-bold text-[#1e293b]">${icon} ${escapeHTML(h.label)}</span>
            <span class="ml-1.5 font-mono text-[10px] text-slate-400 truncate inline-block max-w-[210px] align-bottom">${escapeHTML(
              h.target
            )}</span>
          </div>
          <button type="button" onclick="removeDraftHook(${idx})" class="text-slate-400 hover:text-rose-600 font-bold px-1">&times;</button>
        </div>
      `;
    })
    .join('');
}

function addDraftHook() {
  const type = document.getElementById('newHookType').value;
  const labelInput = document.getElementById('newHookLabel');
  const targetInput = document.getElementById('newHookTarget');
  const target = targetInput.value.trim().replace(/^["']|["']$/g, '');
  if (!target) {
    showToast('请先填写跳转网址、协议或本地路径');
    return;
  }
  const defaultLabel = type === 'web' ? '打开网页' : type === 'scheme' ? '唤起软件' : '打开本地';
  draftHooks.push({
    id: generateShortId('hk'),
    type,
    label: labelInput.value.trim() || defaultLabel,
    target,
  });
  labelInput.value = '';
  targetInput.value = '';
  renderDraftHooks();
}

function removeDraftHook(idx) {
  draftHooks.splice(idx, 1);
  renderDraftHooks();
}

function saveDetailModal() {
  const title = document.getElementById('fieldTitle').value.trim();
  if (!title) {
    showToast('事件标题不能为空哦');
    return;
  }
  const notes = document.getElementById('fieldNotes').value.trim();
  const pickedDate = document.getElementById('fieldDate').value || activeDate;

  if (editingType === 'timeline') {
    const time = document.getElementById('fieldTime').value || '10:00';
    const reminderMinutes = Number(document.getElementById('fieldReminder').value);
    let targetItem = null;
    if (editingId) {
      targetItem = appData.timeline.find((t) => t.id === editingId);
      if (targetItem) {
        targetItem.title = title;
        targetItem.date = pickedDate;
        targetItem.time = time;
        targetItem.reminderMinutes = reminderMinutes;
        targetItem.notes = notes;
        targetItem.checklist = draftChecklist;
        targetItem.hooks = draftHooks;
        targetItem.notifiedDate = '';
      }
    } else {
      targetItem = {
        id: generateUuid(),
        date: pickedDate,
        time,
        title,
        reminderMinutes,
        notes,
        checklist: draftChecklist,
        hooks: draftHooks,
        notifiedDate: '',
      };
      appData.timeline.push(targetItem);
    }
    if (targetItem) persistItemMutation('timeline', targetItem);
  } else {
    const zone = document.getElementById('fieldZone').value;
    const isCrossDay = document.getElementById('fieldCrossDay').checked;
    const finalDate = isCrossDay ? 'any' : pickedDate;

    let targetTask = null;
    if (editingId) {
      targetTask = appData.tasks.find((t) => t.id === editingId);
      if (targetTask) {
        targetTask.title = title;
        targetTask.zone = zone;
        targetTask.date = finalDate;
        targetTask.notes = notes;
        targetTask.checklist = draftChecklist;
        targetTask.hooks = draftHooks;
      }
    } else {
      targetTask = {
        id: generateUuid(),
        date: finalDate,
        zone,
        title,
        done: false,
        notes,
        checklist: draftChecklist,
        hooks: draftHooks,
      };
      appData.tasks.push(targetTask);
    }
    if (targetTask) persistItemMutation('task', targetTask);
  }

  renderAll();
  closeDetailModal();
}

function deleteCurrentDetail() {
  if (!editingId) return;
  const targetId = editingId;
  if (editingType === 'timeline') {
    appData.timeline = appData.timeline.filter((t) => t.id !== targetId);
  } else {
    appData.tasks = appData.tasks.filter((t) => t.id !== targetId);
  }
  persistItemDeletion(targetId);
  renderAll();
  closeDetailModal();
  showToast('已删除该条目');
}

// ==================== MINI STICKY NOTE MODE & GLOBAL SHORTCUT ====================
async function toggleMiniMode(forceState) {
  const now = Date.now();
  if (typeof forceState !== 'boolean' && now - lastMiniToggleTs < 240) {
    return;
  }
  lastMiniToggleTs = now;

  isMiniMode = typeof forceState === 'boolean' ? forceState : !isMiniMode;

  if (isMiniMode) {
    closeDetailModal();
    closeReminderModal();
    closeSettingsModal();
    closeAuthModal();
    closeSummaryHistoryModal();
  }

  if (isTauriEnv()) {
    document.body.classList.toggle('tauri-mini-window', isMiniMode);
  }

  document.getElementById('fullBoardView').classList.toggle('hidden', isMiniMode);
  document.getElementById('miniStickyView').classList.toggle('hidden', !isMiniMode);
  if (isMiniMode) renderMiniSticky();

  if (isTauriEnv()) {
    await applyNativeMiniWindowMode(isMiniMode);
  }
}

function initMiniDrag() {
  const card = document.getElementById('miniStickyCard');
  const handle = document.getElementById('miniDragHandle');
  if (!card || !handle) return;

  let dragging = false;
  let startX = 0;
  let startY = 0;
  let origLeft = 0;
  let origTop = 0;

  handle.addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) return;
    if (isTauriEnv()) {
      startNativeWindowDrag();
      return;
    }
    dragging = true;
    const rect = card.getBoundingClientRect();
    origLeft = rect.left;
    origTop = rect.top;
    startX = e.clientX;
    startY = e.clientY;
    card.style.right = 'auto';
    card.style.left = `${origLeft}px`;
    card.style.top = `${origTop}px`;
  });

  window.addEventListener('mousemove', (e) => {
    if (!dragging || isTauriEnv()) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    card.style.left = `${Math.max(8, Math.min(window.innerWidth - card.offsetWidth - 8, origLeft + dx))}px`;
    card.style.top = `${Math.max(8, Math.min(window.innerHeight - card.offsetHeight - 8, origTop + dy))}px`;
  });

  window.addEventListener('mouseup', () => {
    dragging = false;
  });
}

// ==================== CLOCK, SOUND & WINDOWS SYSTEM NOTIFICATIONS ====================
function updateClockAndCheckReminders() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const yyyy = now.getFullYear();
  const mo = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');

  const clockEl = document.getElementById('liveClock');
  const dateEl = document.getElementById('liveDate');
  const miniClockEl = document.getElementById('miniClock');
  if (clockEl) clockEl.textContent = `${hh}:${mm}:${ss}`;
  if (dateEl) dateEl.textContent = `${yyyy}/${mo}/${dd}`;
  if (miniClockEl) miniClockEl.textContent = `${hh}:${mm}`;

  // Only fire reminders for schedules belonging to TODAY
  if (now.getSeconds() % 5 === 0) {
    const todayStr = `${yyyy}-${mo}-${dd}`;
    const nowTotalMin = now.getHours() * 60 + now.getMinutes();
    appData.timeline.forEach((item) => {
      if ((item.date || todayStr) !== todayStr) return;
      if (item.notifiedDate === todayStr || item.reminderMinutes < 0 || !item.time) return;
      const [ih, im] = item.time.split(':').map(Number);
      if (Number.isNaN(ih) || Number.isNaN(im)) return;
      const triggerMin = ih * 60 + im - item.reminderMinutes;
      if (nowTotalMin === triggerMin) {
        item.notifiedDate = todayStr;
        saveDataCacheOnly();
        const leadLabel = item.reminderMinutes === 0 ? '现在到点啦' : `还有 ${item.reminderMinutes} 分钟开始`;
        // On Capacitor mobile, OS AlarmManager/UNUserNotificationCenter already delivers the system banner;
        // avoid sending a duplicate second OS banner if scheduled alarm just fired, while playing custom sound + in-app toast.
        showReminderPopup(item, leadLabel, { skipOsBanner: isCapacitorNative() });
      }
    });
  }
}

function playSelectedSound() {
  playReminderSound(appSettings, sessionCustomAudioUrl, showToast);
}

function showReminderPopup(item, leadLabel, { skipOsBanner = false } = {}) {
  playSelectedSound();

  if (!skipOsBanner) {
    const notifTitle = `🔔 ${item.time} · ${item.title}`;
    const notifBody = leadLabel + (item.notes ? `\n${item.notes}` : '');
    dispatchSystemNotification(notifTitle, notifBody);
  }

  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = 'pointer-events-auto toast-enter neo-box rounded-sm p-3.5 bg-white space-y-1.5';
  el.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <span class="text-xs font-extrabold text-[#3b82f6]">🔔 日程提醒 · ${escapeHTML(item.time)}</span>
      <button type="button" onclick="this.closest('.toast-enter').remove()" class="text-slate-400 hover:text-slate-800 font-bold leading-none">&times;</button>
    </div>
    <div class="text-sm font-extrabold text-[#1e293b]">${escapeHTML(item.title)}</div>
    <div class="text-xs text-slate-500">${escapeHTML(leadLabel)}</div>
  `;
  container.appendChild(el);
  setTimeout(() => {
    if (el.parentNode) el.remove();
  }, 8000);
}

function showToast(msg) {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const el = document.createElement('div');
  el.className =
    'pointer-events-auto toast-enter neo-box-sm rounded-sm px-3.5 py-2.5 bg-white text-xs font-bold text-[#1e293b] flex items-center justify-between gap-3';
  el.innerHTML = `
    <span class="break-words">${escapeHTML(msg)}</span>
    <button type="button" onclick="this.parentNode.remove()" class="text-slate-400 hover:text-slate-800 font-bold leading-none">&times;</button>
  `;
  container.appendChild(el);
  setTimeout(() => {
    if (el.parentNode) el.remove();
  }, 4200);
}

// ==================== REMINDER & SOUND MODAL ====================
function updateNotifBadgeUI() {
  const badge = document.getElementById('notifPermBadge');
  const dot = document.getElementById('notifDot');
  if (!badge || !dot) return;

  const state = getCachedNotificationState();
  if (state === 'unsupported') {
    badge.textContent = '不支持';
    badge.className = 'ml-1 px-1.5 py-0.5 font-bold rounded-sm bg-slate-100 text-slate-600';
    dot.className = 'w-2 h-2 rounded-full bg-slate-300 inline-block';
  } else if (state === 'granted') {
    badge.textContent = isTauriEnv()
      ? 'Windows 原生通知已就绪'
      : isCapacitorNative()
      ? '手机后台通知已开启'
      : '已开启';
    badge.className = 'ml-1 px-1.5 py-0.5 font-bold rounded-sm bg-emerald-100 text-emerald-700';
    dot.className = 'w-2 h-2 rounded-full bg-emerald-500 inline-block';
  } else if (state === 'denied') {
    badge.textContent = '已拒绝（请在系统设置开启）';
    badge.className = 'ml-1 px-1.5 py-0.5 font-bold rounded-sm bg-rose-100 text-rose-700';
    dot.className = 'w-2 h-2 rounded-full bg-rose-500 inline-block';
  } else {
    badge.textContent = '点击右侧授权开启';
    badge.className = 'ml-1 px-1.5 py-0.5 font-bold rounded-sm bg-amber-100 text-amber-800';
    dot.className = 'w-2 h-2 rounded-full bg-amber-400 inline-block';
  }

  // Mobile Android Exact Alarm & Background Guidance Box
  const mobileBox = document.getElementById('mobileBackgroundPermBox');
  const exactBadge = document.getElementById('exactAlarmBadge');
  const exactBtn = document.getElementById('btnOpenExactAlarmSetting');
  if (mobileBox && isCapacitorNative() && getCapacitorPlatform() === 'android') {
    mobileBox.classList.remove('hidden');
    const exactState = getMobileExactAlarmState();
    if (exactBadge && exactBtn) {
      if (exactState === 'granted') {
        exactBadge.textContent = '已开启准点唤醒';
        exactBadge.className = 'ml-1 px-1.5 py-0.5 font-bold rounded-sm bg-emerald-100 text-emerald-700';
        exactBtn.classList.add('hidden');
      } else {
        exactBadge.textContent = '待开启';
        exactBadge.className = 'ml-1 px-1.5 py-0.5 font-bold rounded-sm bg-amber-100 text-amber-800';
        exactBtn.classList.remove('hidden');
      }
    }
  }
}

async function requestSystemNotification() {
  const granted = await ensureNativeNotificationPermission();
  updateNotifBadgeUI();
  if (granted) {
    if (isCapacitorNative()) {
      syncMobileScheduledNotifications(appData.timeline);
      showToast('✅ 手机系统与后台锁屏通知已开启！所有未来日程已注册后台闹钟');
    } else {
      showToast('✅ 系统原生桌面通知已开启！');
    }
  } else {
    showToast(
      isCapacitorNative()
        ? '⚠️ 通知权限被系统拒绝，请前往手机「设置 → 应用 → Matrix Note → 通知」手动开启'
        : '未开启系统通知权限，将使用应用内弹窗提醒'
    );
  }
}

async function handleOpenExactAlarmSettings() {
  await openMobileExactAlarmSettings();
  await checkNativeNotificationState();
  updateNotifBadgeUI();
  syncMobileScheduledNotifications(appData.timeline);
  await refreshNotifDiagUI();
}

function setDiagOutputText(text) {
  const el1 = document.getElementById('notifDiagOutputReminder');
  const el2 = document.getElementById('notifDiagOutputSettings');
  if (el1) el1.textContent = text;
  if (el2) el2.textContent = text;
}

async function refreshNotifDiagUI() {
  setDiagOutputText('正在查询原生通知权限与系统排队队列...');
  const report = await collectNotificationDiagnostics();
  setDiagOutputText(report);
}

async function triggerFiveSecondNativeTest() {
  setDiagOutputText('正在注册 5 秒后原生通知，请稍候...');
  const report = await scheduleFiveSecondNativeTest();
  setDiagOutputText(report);
  showToast('⏱️ 已注册 5 秒后原生通知，现在可切回手机桌面等待 5 秒！');
}

function syncReminderModalUI() {
  updateNotifBadgeUI();
  const hasCustom = Boolean(sessionCustomAudioUrl || appSettings.customAudioData);
  document.getElementById('customSoundRadioWrap').classList.toggle('hidden', !hasCustom);

  document.querySelectorAll('input[name="soundType"]').forEach((r) => {
    r.checked = r.value === (appSettings.soundType || 'chime');
  });

  const vol = appSettings.volume ?? 75;
  document.getElementById('volumeSlider').value = vol;
  document.getElementById('volumeValueText').textContent = `${vol}%`;
  document.getElementById('defaultReminderSelect').value = String(appSettings.defaultReminder ?? 5);

  const statusEl = document.getElementById('customAudioStatus');
  if (hasCustom && appSettings.customAudioName) {
    statusEl.innerHTML = `
      <span class="font-bold text-[#3b82f6] truncate">已加载：${escapeHTML(appSettings.customAudioName)}</span>
      <button type="button" onclick="clearCustomAudio()" class="text-rose-600 hover:text-rose-800 font-bold whitespace-nowrap ml-2">清除并切回内置</button>
    `;
  } else {
    statusEl.innerHTML = `<span>支持 .mp3 / .wav / .ogg / .m4a（小于 2MB 自动本地持久化）</span>`;
  }
}

function onSoundTypeChange(val) {
  appSettings.soundType = val;
  persistSettingsMutation();
  if (val !== 'mute') playSelectedSound();
}

function onVolumeChange(val) {
  appSettings.volume = Number(val);
  document.getElementById('volumeValueText').textContent = `${val}%`;
  persistSettingsMutation();
}

function onDefaultReminderChange(val) {
  appSettings.defaultReminder = Number(val);
  persistSettingsMutation();
}

function handleCustomAudioUpload(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    const dataUrl = e.target.result;
    sessionCustomAudioUrl = dataUrl;
    appSettings.customAudioName = file.name;
    appSettings.soundType = 'custom';
    if (file.size <= 2 * 1024 * 1024) {
      appSettings.customAudioData = dataUrl;
    } else {
      appSettings.customAudioData = '';
      showToast('音频大于 2MB，已在当前会话生效（重启后需重新选择）');
    }
    persistSettingsMutation();
    syncReminderModalUI();
    playSelectedSound();
    showToast(`🎵 已启用自定义提示音：${file.name}`);
  };
  reader.readAsDataURL(file);
  event.target.value = '';
}

function clearCustomAudio() {
  sessionCustomAudioUrl = '';
  appSettings.customAudioName = '';
  appSettings.customAudioData = '';
  if (appSettings.soundType === 'custom') appSettings.soundType = 'chime';
  persistSettingsMutation();
  syncReminderModalUI();
  showToast('已清除自定义音频，切回内置轻柔风铃');
}

function triggerTestReminder() {
  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  showReminderPopup(
    {
      time: timeStr,
      title: '这是一条测试提醒 · Matrix Note',
      notes: 'Windows 系统通知 + 个性化音效运行正常！',
    },
    '测试触发成功'
  );
}

function closeReminderModal() {
  document.getElementById('reminderModal').classList.add('hidden');
}

// ==================== STORAGE & DUAL-MODE SETTINGS MODAL ====================
function updateSyncAndAuthUI() {
  const syncDot = document.getElementById('syncStatusDot');
  const authBtnLabel = document.getElementById('authHeaderLabel');
  const authHeaderDot = document.getElementById('authHeaderDot');

  if (appSettings.mode === 'local') {
    if (syncDot) syncDot.className = 'w-2 h-2 rounded-full bg-[#3b82f6] inline-block';
  } else {
    const rt = getRealtimeState();
    if (currentUser && rt === 'connected') {
      if (syncDot) syncDot.className = 'w-2 h-2 rounded-full bg-emerald-500 inline-block';
    } else if (currentUser) {
      if (syncDot) syncDot.className = 'w-2 h-2 rounded-full bg-amber-400 inline-block';
    } else {
      if (syncDot) syncDot.className = 'w-2 h-2 rounded-full bg-slate-300 inline-block';
    }
  }

  if (authBtnLabel && authHeaderDot) {
    if (currentUser) {
      const shortEmail = (currentUser.email || '已登录').split('@')[0];
      authBtnLabel.textContent = shortEmail;
      const rt = getRealtimeState();
      authHeaderDot.className =
        appSettings.mode !== 'cloud'
          ? 'w-2 h-2 rounded-full bg-slate-300 inline-block'
          : rt === 'connected'
          ? 'w-2 h-2 rounded-full bg-emerald-500 inline-block'
          : 'w-2 h-2 rounded-full bg-amber-400 inline-block';
    } else {
      authBtnLabel.textContent = '登录云同步';
      authHeaderDot.className = 'w-2 h-2 rounded-full bg-slate-300 inline-block';
    }
  }

  const cloudSummaryEl = document.getElementById('settingsCloudAccountSummary');
  if (cloudSummaryEl) {
    if (!isSupabaseConfigured) {
      cloudSummaryEl.innerHTML = `<span class="text-rose-600 font-bold">未检测到 .env 中的 Supabase 配置</span>`;
    } else if (currentUser) {
      const rt = getRealtimeState();
      const rtLabel =
        rt === 'connected'
          ? '🟢 实时双向同步已连接'
          : rt === 'connecting'
          ? '🟡 正在建立实时通道...'
          : '⚪ 待连接（保存为云模式后自动激活）';
      cloudSummaryEl.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div class="font-bold text-[#1e293b]">当前账号：${escapeHTML(currentUser.email)}</div>
            <div class="text-[11px] text-emerald-700 font-semibold mt-0.5">${rtLabel}</div>
          </div>
          <button type="button" onclick="openAuthModal()" class="neo-btn px-2.5 py-1 rounded-sm text-[11px] font-bold text-[#3b82f6]">账号与同步管理</button>
        </div>
      `;
    } else {
      cloudSummaryEl.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-slate-600">尚未登录 Supabase 云账号（未登录时仅在本地缓存）</span>
          <button type="button" onclick="openAuthModal()" class="neo-btn px-2.5 py-1 rounded-sm text-[11px] font-extrabold text-[#3b82f6]">✉️ 邮箱登录 / 注册</button>
        </div>
      `;
    }
  }

  updateLocalFsStatusBanner();
  renderAuthModalBody();
}

function updateLocalFsStatusBanner() {
  const el = document.getElementById('localFsStatusText');
  if (!el) return;
  if (!isTauriEnv()) {
    el.textContent = '提示：当前在浏览器环境中预览；通过 Tauri 桌面端启动后即可自由读写任意本地文件夹。';
    return;
  }
  if (!appSettings.localPath) {
    el.textContent = '请点击「选择文件夹」选择一个本地目录（支持普通目录或 OneDrive / 坚果云同步目录）。';
    return;
  }
  el.textContent = lastLocalFsWriteTime
    ? `✅ 已绑定路径（最近同步 ${lastLocalFsWriteTime}）：${appSettings.localPath}`
    : `📂 当前绑定路径：${appSettings.localPath}`;
}

function toggleLocalPathBox() {
  const selected = document.querySelector('input[name="storageMode"]:checked');
  const isLocal = selected && selected.value === 'local';
  document.getElementById('localPathBox').classList.toggle('hidden', !isLocal);
  document.getElementById('cloudAccountBox').classList.toggle('hidden', isLocal);
}

async function chooseLocalFolder() {
  try {
    const currentInput = document.getElementById('localPathInput').value.trim();
    const filePath = await pickLocalFolderDialog(currentInput || appSettings.localPath);
    if (!filePath) return;
    document.getElementById('localPathInput').value = filePath;
    showToast(`📂 已选定目录，数据文件将保存至：${filePath}`);
  } catch (err) {
    showToast(`打开文件夹选择器失败：${err.message || err}`);
  }
}

async function chooseExistingJsonFile() {
  try {
    const currentInput = document.getElementById('localPathInput').value.trim();
    const filePath = await pickLocalJsonFileDialog(currentInput || appSettings.localPath);
    if (!filePath) return;
    document.getElementById('localPathInput').value = filePath;
    showToast(`📄 已选定 JSON 数据文件：${filePath}`);
  } catch (err) {
    showToast(`打开文件选择器失败：${err.message || err}`);
  }
}

async function reloadFromLocalPathManual() {
  const inputPath = normalizeJsonTargetPath(
    document.getElementById('localPathInput').value.trim() || appSettings.localPath
  );
  if (!inputPath) {
    showToast('请先选择本地文件夹或填写 JSON 路径');
    return;
  }
  try {
    const parsed = await readLocalJsonData(inputPath);
    if (!parsed) {
      showToast('该路径下尚未生成 JSON 文件，点击「保存设置」会自动创建并写入当前数据');
      return;
    }
    const importedData = parsed.data || parsed;
    if (Array.isArray(importedData.timeline) && Array.isArray(importedData.tasks)) {
      appData = normalizeDataShape(importedData);
      if (parsed.settings) {
        appSettings.soundType = parsed.settings.soundType || appSettings.soundType;
        appSettings.volume = parsed.settings.volume ?? appSettings.volume;
        appSettings.defaultReminder = parsed.settings.defaultReminder ?? appSettings.defaultReminder;
      }
      appSettings.localPath = inputPath;
      saveDataCacheOnly();
      saveSettingsCacheOnly();
      loadSummaryIntoEditor(activeDate);
      renderAll();
      showToast(`✅ 已从本地路径读取最新数据：${inputPath}`);
    } else {
      showToast('读取失败：该 JSON 文件结构不是有效的 Matrix Note 数据');
    }
  } catch (err) {
    showToast(`读取本地 JSON 失败：${err.message || err}`);
  }
}

function closeSettingsModal() {
  document.getElementById('settingsModal').classList.add('hidden');
}

async function saveSettings() {
  const selected = document.querySelector('input[name="storageMode"]:checked');
  const nextMode = selected ? selected.value : 'cloud';
  const rawInputPath = document.getElementById('localPathInput').value.trim();

  if (nextMode === 'local') {
    if (!rawInputPath) {
      showToast('请先选择本地存储文件夹或输入 JSON 文件路径');
      return;
    }
    const resolvedPath = normalizeJsonTargetPath(rawInputPath);
    appSettings.mode = 'local';
    appSettings.localPath = resolvedPath;
    saveSettingsCacheOnly();

    await teardownRealtimeSubscription();

    if (isTauriEnv()) {
      try {
        const existing = await readLocalJsonData(resolvedPath);
        if (existing && Array.isArray((existing.data || existing).timeline)) {
          appData = normalizeDataShape(existing.data || existing);
          saveDataCacheOnly();
          loadSummaryIntoEditor(activeDate);
          showToast(`📁 已切换至纯本地模式，并加载已有数据：${resolvedPath}`);
        } else {
          await flushLocalJsonIfNeeded({ silent: false });
        }
      } catch (_err) {
        await flushLocalJsonIfNeeded({ silent: false });
      }
    } else {
      showToast('已记录本地路径配置（在 Tauri 桌面端中生效）');
    }
  } else {
    appSettings.mode = 'cloud';
    if (rawInputPath) {
      appSettings.localPath = normalizeJsonTargetPath(rawInputPath);
    }
    saveSettingsCacheOnly();

    if (currentUser) {
      await activateCloudRealtimeAndPull(currentUser);
      showToast('☁️ 已切换至 Supabase 云同步模式并开启实时双向同步');
    } else {
      showToast('☁️ 已切换至云同步模式，请登录邮箱开启多端同步');
    }
  }

  renderAll();
  closeSettingsModal();
}

async function exportJSON() {
  const payload = {
    version: 4,
    exportedAt: new Date().toISOString(),
    data: appData,
    settings: { ...appSettings, customAudioData: '' },
  };
  const defaultName = `matrix-note-backup-${new Date().toISOString().slice(0, 10)}.json`;

  if (isTauriEnv()) {
    try {
      const savedPath = await saveBackupWithDialog(defaultName, payload);
      if (savedPath) {
        showToast(`✅ 已导出备份至：${savedPath}`);
      }
      return;
    } catch (err) {
      showToast(`导出失败：${err.message || err}`);
      return;
    }
  }

  if (isCapacitorNative()) {
    try {
      await exportMobileJsonBackup(defaultName, payload);
      return;
    } catch (err) {
      showToast(`分享备份文件失败：${err.message || err}`);
      return;
    }
  }

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultName;
  a.click();
  URL.revokeObjectURL(url);
  showToast('✅ 已导出 JSON 备份文件');
}

function importJSON(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const parsed = JSON.parse(e.target.result);
      const importedData = parsed.data || parsed;
      if (Array.isArray(importedData.timeline) && Array.isArray(importedData.tasks)) {
        appData = normalizeDataShape(importedData);
        saveDataCacheOnly();
        loadSummaryIntoEditor(activeDate);

        if (appSettings.mode === 'local' && appSettings.localPath) {
          await flushLocalJsonIfNeeded({ silent: true });
        } else if (appSettings.mode === 'cloud' && currentUser) {
          await pushAllLocalToCloud(currentUser.id, appData, appSettings, { replaceRemote: true });
        }

        renderAll();
        closeSettingsModal();
        showToast('✅ 已成功恢复 JSON 备份数据（含历史总结）！');
      } else {
        showToast('导入失败：JSON 格式不符合 Matrix Note 结构');
      }
    } catch (_err) {
      showToast('导入失败：文件不是有效的 JSON');
    }
  };
  reader.readAsText(file);
  event.target.value = '';
}

// ==================== SUPABASE MINIMALIST AUTH & REALTIME FLOW ====================
function openAuthModal() {
  renderAuthModalBody();
  document.getElementById('authModal').classList.remove('hidden');
  if (!currentUser) {
    setTimeout(() => {
      const emailInput = document.getElementById('authEmailInput');
      if (emailInput) emailInput.focus();
    }, 40);
  }
}

function closeAuthModal() {
  document.getElementById('authModal').classList.add('hidden');
}

function switchAuthTab(mode) {
  authTabMode = mode === 'signup' ? 'signup' : 'signin';
  const msgEl = document.getElementById('authFeedbackMsg');
  if (msgEl) {
    msgEl.textContent = '';
    msgEl.className = 'hidden';
  }
  renderAuthModalBody();
}

function setAuthFeedback(message, isError = true) {
  const msgEl = document.getElementById('authFeedbackMsg');
  if (!msgEl) return;
  if (!message) {
    msgEl.className = 'hidden';
    msgEl.textContent = '';
    return;
  }
  msgEl.className = isError
    ? 'p-2.5 text-xs font-bold bg-rose-50 text-rose-700 border border-rose-300 rounded-sm'
    : 'p-2.5 text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-300 rounded-sm';
  msgEl.textContent = message;
}

function renderAuthModalBody() {
  const loggedOutBox = document.getElementById('authLoggedOutView');
  const loggedInBox = document.getElementById('authLoggedInView');
  if (!loggedOutBox || !loggedInBox) return;

  if (!currentUser) {
    loggedOutBox.classList.remove('hidden');
    loggedInBox.classList.add('hidden');

    const tabSignIn = document.getElementById('tabAuthSignIn');
    const tabSignUp = document.getElementById('tabAuthSignUp');
    const submitBtn = document.getElementById('btnAuthSubmit');

    if (authTabMode === 'signin') {
      tabSignIn.className = 'flex-1 py-1.5 text-xs font-extrabold bg-[#1e293b] text-white rounded-sm';
      tabSignUp.className = 'flex-1 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-sm';
      submitBtn.textContent = '立即登录并开启云同步';
    } else {
      tabSignUp.className = 'flex-1 py-1.5 text-xs font-extrabold bg-[#1e293b] text-white rounded-sm';
      tabSignIn.className = 'flex-1 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-sm';
      submitBtn.textContent = '注册邮箱账号';
    }
  } else {
    loggedOutBox.classList.add('hidden');
    loggedInBox.classList.remove('hidden');

    document.getElementById('authUserEmailText').textContent = currentUser.email || currentUser.id;
    const rt = getRealtimeState();
    const badge = document.getElementById('authRealtimeBadge');
    if (appSettings.mode !== 'cloud') {
      badge.textContent = '📁 当前处于纯本地模式（切回云模式即可实时同步）';
      badge.className = 'inline-block px-2 py-0.5 text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-300 rounded-sm';
    } else if (rt === 'connected') {
      badge.textContent = '🟢 Realtime 实时双向同步已连接';
      badge.className = 'inline-block px-2 py-0.5 text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-sm';
    } else if (rt === 'connecting') {
      badge.textContent = '🟡 正在连接 Realtime 实时通道...';
      badge.className = 'inline-block px-2 py-0.5 text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300 rounded-sm';
    } else {
      badge.textContent = '🔴 实时通道未连接，可点击下方手动同步重连';
      badge.className = 'inline-block px-2 py-0.5 text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-300 rounded-sm';
    }

    const statsEl = document.getElementById('authSyncCounts');
    if (statsEl) {
      statsEl.textContent = `全库共 ${appData.timeline.length} 条日程 · ${appData.tasks.length} 条任务 · ${appData.summaries.length} 篇每日总结`;
    }
  }
}

async function handleAuthFormSubmit(event) {
  event.preventDefault();
  const email = document.getElementById('authEmailInput').value.trim();
  const password = document.getElementById('authPasswordInput').value;
  const submitBtn = document.getElementById('btnAuthSubmit');

  if (!email || !password) {
    setAuthFeedback('请填写完整的邮箱与密码');
    return;
  }
  if (password.length < 6) {
    setAuthFeedback('密码长度至少需要 6 位字符');
    return;
  }

  submitBtn.disabled = true;
  setAuthFeedback(authTabMode === 'signin' ? '正在验证登录...' : '正在创建账号...', false);

  try {
    if (authTabMode === 'signin') {
      const { session, user } = await signInWithEmail(email, password);
      currentUser = session?.user || user;
      appSettings.mode = 'cloud';
      saveSettingsCacheOnly();
      setAuthFeedback('', false);
      document.getElementById('authPasswordInput').value = '';
      await activateCloudRealtimeAndPull(currentUser);
      renderAll();
      closeAuthModal();
      showToast(`☁️ 登录成功，已开启实时同步：${currentUser.email}`);
    } else {
      const { session, user } = await signUpWithEmail(email, password);
      if (session?.user) {
        currentUser = session.user;
        appSettings.mode = 'cloud';
        saveSettingsCacheOnly();
        setAuthFeedback('', false);
        document.getElementById('authPasswordInput').value = '';
        await activateCloudRealtimeAndPull(currentUser);
        renderAll();
        closeAuthModal();
        showToast(`🎉 注册并登录成功：${currentUser.email}`);
      } else if (user) {
        setAuthFeedback('✅ 注册请求已发送！请前往邮箱点击验证链接后再切回「登录账号」。', false);
        authTabMode = 'signin';
        renderAuthModalBody();
      }
    }
  } catch (err) {
    setAuthFeedback(err.message || '认证失败，请检查邮箱密码或网络连接', true);
  } finally {
    submitBtn.disabled = false;
  }
}

async function handleManualCloudPull() {
  if (!currentUser) return;
  if (appSettings.mode !== 'cloud') {
    appSettings.mode = 'cloud';
    saveSettingsCacheOnly();
  }
  showToast('🔄 正在与 Supabase 云端同步...');
  await activateCloudRealtimeAndPull(currentUser);
  showToast('✅ 云端数据与实时通道已刷新');
}

async function handlePushLocalToCloud() {
  if (!currentUser) return;
  try {
    appSettings.mode = 'cloud';
    saveSettingsCacheOnly();
    await pushAllLocalToCloud(currentUser.id, appData, appSettings, { replaceRemote: false });
    await activateCloudRealtimeAndPull(currentUser);
    showToast('📤 已将当前本地面板与历史总结推送至云端');
  } catch (err) {
    showToast(`推送失败：${err.message || err}`);
  }
}

async function handleSignOut() {
  try {
    await signOutAccount();
    currentUser = null;
    renderAll();
    showToast('已退出云端账号，当前数据保留在本地缓存');
  } catch (err) {
    showToast(`退出登录失败：${err.message || err}`);
  }
}

async function activateCloudRealtimeAndPull(user) {
  if (!user || appSettings.mode !== 'cloud' || isCloudSyncing) return;
  isCloudSyncing = true;
  try {
    const cloudState = await pullFullCloudState(user.id, appData.timeline, appSettings);
    if (cloudState) {
      if (cloudState.isBrandNewAccount) {
        await pushAllLocalToCloud(user.id, appData, appSettings, { replaceRemote: false });
      } else {
        appData = normalizeDataShape({
          timeline: cloudState.timeline,
          tasks: cloudState.tasks,
          summaries: cloudState.summaries,
        });
        if (cloudState.remoteSettings) {
          appSettings.soundType = cloudState.remoteSettings.sound_type || appSettings.soundType;
          appSettings.volume = cloudState.remoteSettings.volume ?? appSettings.volume;
          appSettings.defaultReminder =
            cloudState.remoteSettings.default_reminder ?? appSettings.defaultReminder;
        }
        saveDataCacheOnly();
        saveSettingsCacheOnly();
        loadSummaryIntoEditor(activeDate);
      }
    }

    await startRealtimeSubscription(user.id, {
      onStatusChange: () => {
        updateSyncAndAuthUI();
      },
      onRemoteItemUpsert: (row) => {
        if (row.item_type === 'schedule') {
          appData.tasks = appData.tasks.filter((t) => t.id !== row.id);
          appData.summaries = appData.summaries.filter((s) => s.id !== row.id);
          const idx = appData.timeline.findIndex((it) => it.id === row.id);
          const existingNotified = idx >= 0 ? appData.timeline[idx].notifiedDate : '';
          const mapped = matrixRowToTimeline(row, appSettings.defaultReminder ?? 5, existingNotified);
          if (idx >= 0) appData.timeline[idx] = mapped;
          else appData.timeline.push(mapped);
        } else if (row.quadrant === 'daily_summary') {
          appData.timeline = appData.timeline.filter((it) => it.id !== row.id);
          appData.tasks = appData.tasks.filter((t) => t.id !== row.id);
          const mapped = matrixRowToSummary(row);
          const idx = appData.summaries.findIndex((s) => s.id === row.id || s.date === mapped.date);
          if (idx >= 0) appData.summaries[idx] = mapped;
          else appData.summaries.push(mapped);
          if (mapped.date === activeDate && document.activeElement?.id !== 'summaryContentInput' && document.activeElement?.id !== 'summaryNextFocusInput') {
            loadSummaryIntoEditor(activeDate);
          }
        } else {
          appData.timeline = appData.timeline.filter((it) => it.id !== row.id);
          appData.summaries = appData.summaries.filter((s) => s.id !== row.id);
          const idx = appData.tasks.findIndex((t) => t.id === row.id);
          const mapped = matrixRowToTask(row);
          if (idx >= 0) appData.tasks[idx] = mapped;
          else appData.tasks.push(mapped);
        }
        saveDataCacheOnly();
        renderAll();
      },
      onRemoteItemDelete: (deletedId) => {
        const prevLen = appData.timeline.length + appData.tasks.length + appData.summaries.length;
        const deletedSummary = appData.summaries.find((s) => s.id === deletedId);
        appData.timeline = appData.timeline.filter((it) => it.id !== deletedId);
        appData.tasks = appData.tasks.filter((t) => t.id !== deletedId);
        appData.summaries = appData.summaries.filter((s) => s.id !== deletedId);
        if (appData.timeline.length + appData.tasks.length + appData.summaries.length !== prevLen) {
          saveDataCacheOnly();
          if (deletedSummary && deletedSummary.date === activeDate) {
            loadSummaryIntoEditor(activeDate);
          }
          renderAll();
        }
      },
      onRemoteSettingsChange: (row) => {
        appSettings.soundType = row.sound_type || appSettings.soundType;
        appSettings.volume = row.volume ?? appSettings.volume;
        appSettings.defaultReminder = row.default_reminder ?? appSettings.defaultReminder;
        saveSettingsCacheOnly();
        if (!document.getElementById('reminderModal').classList.contains('hidden')) {
          syncReminderModalUI();
        }
      },
    });
    renderAll();
  } catch (err) {
    showToast(`☁️ 云端同步异常：${err.message || err}`);
  } finally {
    isCloudSyncing = false;
  }
}

// ==================== BOOTSTRAP ====================
async function bootstrapApp() {
  // On mobile/web browser (outside Tauri desktop), always run in Supabase Cloud mode & register PWA Service Worker
  if (!isTauriEnv()) {
    if (appSettings.mode !== 'cloud') {
      appSettings.mode = 'cloud';
      saveSettingsCacheOnly();
    }
    const localCard = document.getElementById('localModeRadioCard');
    if (localCard) localCard.classList.add('hidden');
    if ('serviceWorker' in navigator && !window.Capacitor) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  Object.assign(window, {
    switchMobileTab,
    setActiveDate,
    shiftActiveDate,
    jumpRelativeDay,
    rolloverOverdueTasksToToday,
    scrollToDailySummary,
    quickMoveTaskToZone,
    openDetailModal,
    closeDetailModal,
    saveDetailModal,
    deleteCurrentDetail,
    onCrossDayToggle,
    onFieldZoneChange,
    addDraftSubtask,
    toggleDraftSubtask,
    removeDraftSubtask,
    onHookTypeChange,
    fillScheme,
    addDraftHook,
    removeDraftHook,
    browseHookLocalPath,
    triggerHook,
    triggerHookEncoded,
    toggleTaskDone,
    toggleMiniMode,
    minimizeMiniWindow: minimizeNativeWindow,
    selectSummaryMood,
    onSummaryEditorInput,
    saveCurrentSummaryManual,
    deleteActiveDateSummary,
    insertCompletedIntoSummary,
    openSummaryHistoryModal,
    closeSummaryHistoryModal,
    renderSummaryHistoryList,
    jumpToSummaryDate,
    deleteHistorySummaryById,
    closeReminderModal,
    onSoundTypeChange,
    onVolumeChange,
    onDefaultReminderChange,
    handleCustomAudioUpload,
    clearCustomAudio,
    requestSystemNotification,
    handleOpenExactAlarmSettings,
    refreshNotifDiagUI,
    triggerFiveSecondNativeTest,
    playSelectedSound,
    triggerTestReminder,
    closeSettingsModal,
    toggleLocalPathBox,
    chooseLocalFolder,
    chooseExistingJsonFile,
    reloadFromLocalPathManual,
    saveSettings,
    exportJSON,
    importJSON,
    openAuthModal,
    closeAuthModal,
    switchAuthTab,
    handleAuthFormSubmit,
    handleManualCloudPull,
    handlePushLocalToCloud,
    handleSignOut,
  });

  document.getElementById('draftQuickForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('draftQuickInput');
    const title = input.value.trim();
    if (!title) return;
    const newTask = {
      id: generateUuid(),
      date: 'any',
      zone: 'inbox',
      title,
      done: false,
      notes: '',
      checklist: [],
      hooks: [],
    };
    appData.tasks.unshift(newTask);
    input.value = '';
    persistItemMutation('task', newTask);
    renderAll();
  });

  document.getElementById('btnToggleMini').addEventListener('click', () => toggleMiniMode(true));

  document.getElementById('btnOpenSummaryHistory').addEventListener('click', () => {
    openSummaryHistoryModal();
  });

  document.getElementById('btnReminderPanel').addEventListener('click', () => {
    syncReminderModalUI();
    refreshNotifDiagUI();
    document.getElementById('reminderModal').classList.remove('hidden');
  });

  document.getElementById('btnOpenSettings').addEventListener('click', () => {
    document.querySelectorAll('input[name="storageMode"]').forEach((r) => {
      r.checked = r.value === (appSettings.mode || 'cloud');
    });
    document.getElementById('localPathInput').value = appSettings.localPath || '';
    toggleLocalPathBox();
    updateSyncAndAuthUI();
    refreshNotifDiagUI();
    document.getElementById('settingsModal').classList.remove('hidden');
  });

  document.getElementById('btnAuthStatus').addEventListener('click', () => {
    openAuthModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.key.toLowerCase() === 'm') {
      if (!isGlobalShortcutActive()) {
        e.preventDefault();
        toggleMiniMode();
      }
    }
  });

  setupDropZones();
  initMiniDrag();
  loadSummaryIntoEditor(activeDate);
  renderAll();
  updateClockAndCheckReminders();
  setInterval(updateClockAndCheckReminders, 1000);

  await initNativeNotificationsOnBoot();
  updateNotifBadgeUI();
  if (isCapacitorNative()) {
    syncMobileScheduledNotifications(appData.timeline);
  }

  if (isTauriEnv()) {
    await setupGlobalShortcut(() => {
      toggleMiniMode();
    });
  }

  if (appSettings.mode === 'local' && appSettings.localPath && isTauriEnv()) {
    try {
      const localJson = await readLocalJsonData(appSettings.localPath);
      if (localJson && Array.isArray((localJson.data || localJson).timeline)) {
        appData = normalizeDataShape(localJson.data || localJson);
        saveDataCacheOnly();
        loadSummaryIntoEditor(activeDate);
        renderAll();
      } else {
        await flushLocalJsonIfNeeded({ silent: true });
      }
    } catch (err) {
      showToast(`⚠️ 启动读取本地 JSON 失败：${err.message || err}`);
    }
  }

  if (isSupabaseConfigured && supabase) {
    try {
      const session = await getInitialSession();
      if (session?.user) {
        currentUser = session.user;
        updateSyncAndAuthUI();
        if (appSettings.mode === 'cloud') {
          await activateCloudRealtimeAndPull(currentUser);
        }
      }
    } catch (_e) {}

    supabase.auth.onAuthStateChange((event, session) => {
      const nextUser = session?.user || null;
      const prevUserId = currentUser?.id || null;
      currentUser = nextUser;
      updateSyncAndAuthUI();

      setTimeout(() => {
        if (event === 'SIGNED_OUT' || !nextUser) {
          teardownRealtimeSubscription().then(() => updateSyncAndAuthUI());
        } else if (nextUser.id !== prevUserId && appSettings.mode === 'cloud') {
          activateCloudRealtimeAndPull(nextUser);
        }
      }, 0);
    });

    // Mobile/desktop wakeup auto-resync (reconnects suspended mobile WebSockets immediately on screen unlock)
    let lastWakeSyncTs = 0;
    const tryForegroundResync = () => {
      if (!currentUser || appSettings.mode !== 'cloud') return;
      const now = Date.now();
      if (now - lastWakeSyncTs < 4500) return;
      lastWakeSyncTs = now;
      activateCloudRealtimeAndPull(currentUser);
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') tryForegroundResync();
    });
    window.addEventListener('online', tryForegroundResync);
  }
}

window.addEventListener('DOMContentLoaded', bootstrapApp);
