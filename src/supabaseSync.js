import { createClient } from '@supabase/supabase-js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function generateUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function isValidUuid(id) {
  return typeof id === 'string' && UUID_REGEX.test(id);
}

export function ensureUuid(id) {
  return isValidUuid(id) ? id : generateUuid();
}

function getLocalTodayStr() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

// Normalize env URL (strip accidental /rest/v1/ or trailing slashes)
const rawUrl = String(import.meta.env.VITE_SUPABASE_URL || '').trim();
const supabaseUrl = rawUrl.replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
const supabaseKey = String(
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    import.meta.env.VITE_SUPABASE_ANON_KEY ||
    ''
).trim();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseKey);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    })
  : null;

// ==================== ROW MAPPERS ====================
const VALID_ZONES = ['q1', 'q2', 'q3', 'q4', 'inbox'];

export function timelineToMatrixRow(item, userId) {
  const datePart = /^\d{4}-\d{2}-\d{2}$/.test(item.date || '') ? item.date : getLocalTodayStr();
  const timePart = item.time || '10:00';
  return {
    id: ensureUuid(item.id),
    user_id: userId,
    item_type: 'schedule',
    quadrant: `rem:${Number(item.reminderMinutes ?? 5)}`,
    title: String(item.title || '未命名日程'),
    time_str: `${datePart} ${timePart}`,
    completed: false,
    notes: item.notes || '',
    subtasks: Array.isArray(item.checklist) ? item.checklist : [],
    hooks: Array.isArray(item.hooks) ? item.hooks : [],
    updated_at: new Date().toISOString(),
  };
}

export function taskToMatrixRow(task, userId) {
  const zone = VALID_ZONES.includes(task.zone) ? task.zone : 'inbox';
  let dateVal = task.date || (zone === 'inbox' ? 'any' : getLocalTodayStr());
  if (dateVal !== 'any' && !/^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
    dateVal = getLocalTodayStr();
  }
  return {
    id: ensureUuid(task.id),
    user_id: userId,
    item_type: 'task',
    quadrant: zone,
    title: String(task.title || '未命名任务'),
    time_str: dateVal,
    completed: Boolean(task.done),
    notes: task.notes || '',
    subtasks: Array.isArray(task.checklist) ? task.checklist : [],
    hooks: Array.isArray(task.hooks) ? task.hooks : [],
    updated_at: new Date().toISOString(),
  };
}

export function summaryToMatrixRow(summary, userId) {
  const datePart = /^\d{4}-\d{2}-\d{2}$/.test(summary.date || '') ? summary.date : getLocalTodayStr();
  return {
    id: ensureUuid(summary.id),
    user_id: userId,
    item_type: 'task',
    quadrant: 'daily_summary',
    title: String(summary.mood || 'steady'),
    time_str: datePart,
    completed: true,
    notes: summary.content || '',
    subtasks: [
      {
        mood: summary.mood || 'steady',
        nextFocus: summary.nextFocus || '',
      },
    ],
    hooks: [],
    updated_at: new Date().toISOString(),
  };
}

export function matrixRowToTimeline(row, defaultReminder = 5, existingNotifiedDate = '') {
  let reminderMinutes = defaultReminder;
  if (typeof row.quadrant === 'string' && row.quadrant.startsWith('rem:')) {
    const parsed = Number(row.quadrant.slice(4));
    if (!Number.isNaN(parsed)) reminderMinutes = parsed;
  }

  let date = row.created_at ? String(row.created_at).slice(0, 10) : getLocalTodayStr();
  let time = '10:00';
  const rawTimeStr = String(row.time_str || '').trim();
  const dtMatch = rawTimeStr.match(/^(\d{4}-\d{2}-\d{2})[T\s]+(\d{2}:\d{2})/);
  if (dtMatch) {
    date = dtMatch[1];
    time = dtMatch[2];
  } else if (/^\d{2}:\d{2}/.test(rawTimeStr)) {
    time = rawTimeStr.slice(0, 5);
  }

  return {
    id: row.id,
    date,
    time,
    title: row.title || '',
    reminderMinutes,
    notes: row.notes || '',
    checklist: Array.isArray(row.subtasks) ? row.subtasks : [],
    hooks: Array.isArray(row.hooks) ? row.hooks : [],
    notifiedDate: existingNotifiedDate || '',
    updatedAt: row.updated_at || '',
  };
}

export function matrixRowToTask(row) {
  const zone = VALID_ZONES.includes(row.quadrant) ? row.quadrant : 'inbox';
  const rawDate = String(row.time_str || '').trim();
  let date = '';
  if (rawDate === 'any') {
    date = 'any';
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    date = rawDate;
  } else {
    date = zone === 'inbox' ? 'any' : row.created_at ? String(row.created_at).slice(0, 10) : getLocalTodayStr();
  }

  return {
    id: row.id,
    date,
    zone,
    title: row.title || '',
    done: Boolean(row.completed),
    notes: row.notes || '',
    checklist: Array.isArray(row.subtasks) ? row.subtasks : [],
    hooks: Array.isArray(row.hooks) ? row.hooks : [],
    updatedAt: row.updated_at || '',
  };
}

export function matrixRowToSummary(row) {
  const meta = Array.isArray(row.subtasks) && row.subtasks[0] ? row.subtasks[0] : {};
  const rawDate = String(row.time_str || '').trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? rawDate
    : row.created_at
    ? String(row.created_at).slice(0, 10)
    : getLocalTodayStr();
  return {
    id: row.id,
    date,
    mood: meta.mood || row.title || 'steady',
    content: row.notes || '',
    nextFocus: meta.nextFocus || '',
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

// ==================== REALTIME & SYNC CONTROLLER ====================
let activeChannel = null;
let realtimeState = 'disconnected';
const recentLocalMutations = new Map();
let recentSettingsMutationTs = 0;
let settingsDebounceTimer = null;

function markLocalMutation(id) {
  recentLocalMutations.set(id, Date.now());
  setTimeout(() => {
    const ts = recentLocalMutations.get(id);
    if (ts && Date.now() - ts >= 3500) {
      recentLocalMutations.delete(id);
    }
  }, 3600);
}

function isEchoMutation(id, remoteUpdatedAt) {
  const localTs = recentLocalMutations.get(id);
  if (!localTs) return false;
  if (Date.now() - localTs < 1200) return true;
  if (remoteUpdatedAt) {
    const diff = Math.abs(new Date(remoteUpdatedAt).getTime() - localTs);
    if (diff < 1200) return true;
  }
  return false;
}

export function getRealtimeState() {
  return realtimeState;
}

// ==================== AUTH API ====================
export async function getInitialSession() {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data?.session || null;
}

export async function signInWithEmail(email, password) {
  if (!supabase) throw new Error('未配置 Supabase 环境变量');
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw error;
  return data;
}

export async function signUpWithEmail(email, password) {
  if (!supabase) throw new Error('未配置 Supabase 环境变量');
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
  });
  if (error) throw error;
  return data;
}

export async function signOutAccount() {
  await teardownRealtimeSubscription();
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

// ==================== CLOUD CRUD ====================
export async function pullFullCloudState(userId, currentTimeline = [], currentSettings = {}) {
  if (!supabase || !userId) return null;

  const [itemsRes, settingsRes] = await Promise.all([
    supabase
      .from('matrix_items')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: true }),
    supabase
      .from('user_settings')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  if (itemsRes.error) throw itemsRes.error;
  if (settingsRes.error) throw settingsRes.error;

  const rows = itemsRes.data || [];
  const remoteSettings = settingsRes.data || null;

  const notifiedMap = new Map();
  currentTimeline.forEach((it) => {
    if (it.id && it.notifiedDate) notifiedMap.set(it.id, it.notifiedDate);
  });

  const effectiveDefaultRem = remoteSettings?.default_reminder ?? currentSettings.defaultReminder ?? 5;

  const timeline = [];
  const tasks = [];
  const summaries = [];

  for (const row of rows) {
    if (row.item_type === 'schedule') {
      timeline.push(matrixRowToTimeline(row, effectiveDefaultRem, notifiedMap.get(row.id) || ''));
    } else if (row.quadrant === 'daily_summary') {
      summaries.push(matrixRowToSummary(row));
    } else {
      tasks.push(matrixRowToTask(row));
    }
  }

  return {
    isBrandNewAccount: !remoteSettings && rows.length === 0,
    timeline,
    tasks,
    summaries,
    remoteSettings,
  };
}

export async function pushAllLocalToCloud(userId, appData, appSettings, { replaceRemote = false } = {}) {
  if (!supabase || !userId) return;

  const rows = [
    ...(appData.timeline || []).map((it) => {
      it.id = ensureUuid(it.id);
      markLocalMutation(it.id);
      return timelineToMatrixRow(it, userId);
    }),
    ...(appData.tasks || []).map((tk) => {
      tk.id = ensureUuid(tk.id);
      markLocalMutation(tk.id);
      return taskToMatrixRow(tk, userId);
    }),
    ...(appData.summaries || []).map((sm) => {
      sm.id = ensureUuid(sm.id);
      markLocalMutation(sm.id);
      return summaryToMatrixRow(sm, userId);
    }),
  ];

  if (replaceRemote) {
    const keepIds = new Set(rows.map((r) => r.id));
    const { data: existingRows, error: fetchErr } = await supabase
      .from('matrix_items')
      .select('id')
      .eq('user_id', userId);
    if (fetchErr) throw fetchErr;
    const toDelete = (existingRows || []).map((r) => r.id).filter((id) => !keepIds.has(id));
    if (toDelete.length > 0) {
      toDelete.forEach((id) => markLocalMutation(id));
      const { error: delErr } = await supabase.from('matrix_items').delete().in('id', toDelete);
      if (delErr) throw delErr;
    }
  }

  if (rows.length > 0) {
    const { error: upsertErr } = await supabase
      .from('matrix_items')
      .upsert(rows, { onConflict: 'id' });
    if (upsertErr) throw upsertErr;
  }

  recentSettingsMutationTs = Date.now();
  const { error: setErr } = await supabase.from('user_settings').upsert(
    {
      user_id: userId,
      sound_type: appSettings.soundType || 'chime',
      volume: Math.round(appSettings.volume ?? 75),
      default_reminder: Number(appSettings.defaultReminder ?? 5),
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' }
  );
  if (setErr) throw setErr;
}

export async function upsertSingleCloudItem(userId, kind, item) {
  if (!supabase || !userId) return;
  item.id = ensureUuid(item.id);
  markLocalMutation(item.id);
  const row =
    kind === 'timeline'
      ? timelineToMatrixRow(item, userId)
      : kind === 'summary'
      ? summaryToMatrixRow(item, userId)
      : taskToMatrixRow(item, userId);
  const { error } = await supabase.from('matrix_items').upsert(row, { onConflict: 'id' });
  if (error) throw error;
}

export async function upsertBatchCloudTasks(userId, tasks) {
  if (!supabase || !userId || !tasks.length) return;
  const rows = tasks.map((tk) => {
    tk.id = ensureUuid(tk.id);
    markLocalMutation(tk.id);
    return taskToMatrixRow(tk, userId);
  });
  const { error } = await supabase.from('matrix_items').upsert(rows, { onConflict: 'id' });
  if (error) throw error;
}

export async function deleteSingleCloudItem(userId, itemId) {
  if (!supabase || !userId || !isValidUuid(itemId)) return;
  markLocalMutation(itemId);
  const { error } = await supabase
    .from('matrix_items')
    .delete()
    .eq('id', itemId)
    .eq('user_id', userId);
  if (error) throw error;
}

export function scheduleCloudSettingsUpsert(userId, appSettings, onError) {
  if (!supabase || !userId) return;
  if (settingsDebounceTimer) clearTimeout(settingsDebounceTimer);
  settingsDebounceTimer = setTimeout(async () => {
    try {
      recentSettingsMutationTs = Date.now();
      const { error } = await supabase.from('user_settings').upsert(
        {
          user_id: userId,
          sound_type: appSettings.soundType || 'chime',
          volume: Math.round(appSettings.volume ?? 75),
          default_reminder: Number(appSettings.defaultReminder ?? 5),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );
      if (error && onError) onError(error);
    } catch (err) {
      if (onError) onError(err);
    }
  }, 320);
}

// ==================== REALTIME BIDIRECTIONAL SUBSCRIPTION ====================
export async function teardownRealtimeSubscription() {
  if (activeChannel && supabase) {
    try {
      await supabase.removeChannel(activeChannel);
    } catch (_e) {}
  }
  activeChannel = null;
  realtimeState = 'disconnected';
}

export async function startRealtimeSubscription(userId, callbacks) {
  if (!supabase || !userId) return;
  await teardownRealtimeSubscription();

  realtimeState = 'connecting';
  if (callbacks.onStatusChange) callbacks.onStatusChange(realtimeState);

  const channel = supabase
    .channel(`matrix-bidirectional-${userId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'matrix_items',
      },
      (payload) => {
        const eventType = payload.eventType;
        if (eventType === 'DELETE') {
          const deletedId = payload.old?.id;
          if (!deletedId || isEchoMutation(deletedId)) return;
          if (callbacks.onRemoteItemDelete) callbacks.onRemoteItemDelete(deletedId);
          return;
        }

        const row = payload.new;
        if (!row || (row.user_id && row.user_id !== userId)) return;
        if (isEchoMutation(row.id, row.updated_at)) return;
        if (callbacks.onRemoteItemUpsert) callbacks.onRemoteItemUpsert(row);
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'user_settings',
        filter: `user_id=eq.${userId}`,
      },
      (payload) => {
        if (payload.eventType === 'DELETE') return;
        const row = payload.new;
        if (!row || row.user_id !== userId) return;
        if (Date.now() - recentSettingsMutationTs < 1200) return;
        if (callbacks.onRemoteSettingsChange) callbacks.onRemoteSettingsChange(row);
      }
    )
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        realtimeState = 'connected';
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        realtimeState = 'error';
      } else if (status === 'CLOSED') {
        realtimeState = 'disconnected';
      }
      if (callbacks.onStatusChange) callbacks.onStatusChange(realtimeState);
    });

  activeChannel = channel;
}
