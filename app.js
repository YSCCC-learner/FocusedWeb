(() => {
  'use strict';

  const STORAGE_KEY = 'FocusedPWA_StateV1';
  const LOCAL_ROUTINES_KEY = 'FocusedPWA_LocalRoutinesV2';
  const SYNC_CONFIG_KEY = 'FocusedPWA_SyncConfigV1';
  const DEFAULT_SUPABASE_URL = 'https://hklcjsnupoueruggegdd.supabase.co';
  const DEFAULT_SUPABASE_KEY = 'sb_publishable_AR2dg_MkoNtHkcL76j3FPQ_yvP7bV9P';
  const CATEGORIES = ['餐饮', '交通', '购物', '娱乐', '学习', '其他'];
  const MAX_PINNED_TODOS = 3;
  const SPARKLE_COLORS = ['#ffcc2e', '#38d17a', '#2ea3ff', '#ff6b61', '#b86bff', '#ffb833', '#33dbb8', '#4d8fff'];

  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

  const defaultRoutine = () => {
    const mins = 45;
    const item = {
      id: 'default-water',
      title: '喝水',
      intervalMinutes: mins,
      startHour: 9,
      endHour: 21,
      remainingSeconds: mins * 60,
      isRunning: true,
      activeHoursEnabled: true,
      nextFireDate: null
    };
    item.nextFireDate = adjustIntoActiveWindow(Date.now() + mins * 60000, item);
    return item;
  };

  const defaultState = () => ({
    updatedAt: Date.now(),
    todo: {
      lists: [{ id: 'default-list', title: '日常待办', items: [] }],
      selectedListId: 'default-list',
      completedKeys: [],
      completedRecords: [],
      pinnedKeys: []
    },
    reminders: {
      items: [],
      archivedItems: []
    },
    expenses: {
      records: [],
      reports: []
    }
  });

  // 通用时间窗口计算（供周期倒计时真实墙钟使用）
  function isWithinActiveHours(item, now = new Date()) {
    if (!item.activeHoursEnabled) return true;
    const h = now.getHours();
    if (item.startHour === item.endHour) return true;
    if (item.startHour < item.endHour) return h >= item.startHour && h < item.endHour;
    return h >= item.startHour || h < item.endHour;
  }

  function nextActiveWindowStart(afterMs, startHour) {
    const d = new Date(afterMs);
    const sameDay = new Date(d.getFullYear(), d.getMonth(), d.getDate(), startHour, 0, 0, 0);
    if (sameDay.getTime() > afterMs) return sameDay.getTime();
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, startHour, 0, 0, 0).getTime();
  }

  function adjustIntoActiveWindow(candidateMs, item) {
    if (!item.activeHoursEnabled) return candidateMs;
    if (isWithinActiveHours(item, new Date(candidateMs))) return candidateMs;
    return nextActiveWindowStart(candidateMs, item.startHour);
  }

  let state = loadState();
  let routines = loadLocalRoutines();
  let syncConfig = loadSyncConfig();
  let ui = {
    activeTab: 'todo',
    showTodoArchive: false,
    editingTodo: null, // { listTitle, oldText }
    completingKeys: new Set(),
    celebrationTimer: null,
    showRemArchive: false,
    editingRemId: null,
    selectedCategory: '餐饮',
    expSubTab: 'detail',
    editingExpId: null,
    undoAction: null,
    undoTimer: null
  };

  function normalizeState(raw) {
    const base = defaultState();
    if (!raw || typeof raw !== 'object') return base;
    const mergedTodo = Object.assign(base.todo, raw.todo || {});
    if (!Array.isArray(mergedTodo.lists) || mergedTodo.lists.length === 0) {
      mergedTodo.lists = base.todo.lists;
    }
    if (!Array.isArray(mergedTodo.completedKeys)) mergedTodo.completedKeys = [];
    if (!Array.isArray(mergedTodo.completedRecords)) mergedTodo.completedRecords = [];
    if (!Array.isArray(mergedTodo.pinnedKeys)) mergedTodo.pinnedKeys = [];

    const mergedReminders = Object.assign(base.reminders, raw.reminders || {});
    if (!Array.isArray(mergedReminders.items)) mergedReminders.items = [];
    if (!Array.isArray(mergedReminders.archivedItems)) mergedReminders.archivedItems = [];

    const mergedExpenses = Object.assign(base.expenses, raw.expenses || {});
    if (!Array.isArray(mergedExpenses.records)) mergedExpenses.records = [];
    if (!Array.isArray(mergedExpenses.reports)) mergedExpenses.reports = [];

    return {
      updatedAt: raw.updatedAt || Date.now(),
      todo: mergedTodo,
      reminders: mergedReminders,
      expenses: mergedExpenses
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        return normalizeState(JSON.parse(raw));
      }
    } catch (_) {}
    return defaultState();
  }

  function saveState(pushCloud = true) {
    state.updatedAt = Date.now();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    if (pushCloud && isSyncEnabled()) {
      pushToSupabase();
    }
  }

  // MARK: - 周期倒计时本机独立存储（绝不走 Supabase 云同步，手机/电脑分开）
  function loadLocalRoutines() {
    try {
      const rawLocal = localStorage.getItem(LOCAL_ROUTINES_KEY);
      if (rawLocal) {
        const arr = JSON.parse(rawLocal);
        if (Array.isArray(arr)) return arr;
      }
      // 首次从旧版 state.routines 迁移到本机独立存储
      const rawOld = localStorage.getItem(STORAGE_KEY);
      if (rawOld) {
        const old = JSON.parse(rawOld);
        if (Array.isArray(old.routines) && old.routines.length > 0) {
          const migrated = old.routines.map((r) => ({
            ...r,
            nextFireDate: r.isRunning
              ? adjustIntoActiveWindow(Date.now() + Math.max(1, r.remainingSeconds || r.intervalMinutes * 60) * 1000, r)
              : null
          }));
          localStorage.setItem(LOCAL_ROUTINES_KEY, JSON.stringify(migrated));
          return migrated;
        }
      }
    } catch (_) {}
    const initial = [defaultRoutine()];
    localStorage.setItem(LOCAL_ROUTINES_KEY, JSON.stringify(initial));
    return initial;
  }

  function saveLocalRoutines() {
    localStorage.setItem(LOCAL_ROUTINES_KEY, JSON.stringify(routines));
  }

  function reconcileRoutines(notify = true) {
    const now = Date.now();
    let dirty = false;
    routines.forEach((item) => {
      if (!item.isRunning) return;
      const intervalMs = Math.max(1, item.intervalMinutes) * 60000;
      if (!item.nextFireDate || !Number.isFinite(item.nextFireDate)) {
        const remMs = Math.max(1, item.remainingSeconds || item.intervalMinutes * 60) * 1000;
        item.nextFireDate = adjustIntoActiveWindow(now + remMs, item);
        dirty = true;
      }
      if (now >= item.nextFireDate) {
        if (notify) {
          sendBrowserNotification('周期倒计时', `已满 ${item.intervalMinutes} 分钟，该「${item.title}」了！`);
          showUndoToast(`⏰ 已满 ${item.intervalMinutes} 分钟，该「${item.title}」了！`, null);
        }
        let next = item.nextFireDate;
        while (next <= now) {
          next = adjustIntoActiveWindow(next + intervalMs, item);
        }
        item.nextFireDate = next;
        dirty = true;
      }
      const nextRem = isWithinActiveHours(item, new Date(now))
        ? Math.max(0, Math.ceil((item.nextFireDate - now) / 1000))
        : Math.max(0, Math.ceil(item.intervalMinutes * 60));
      if (nextRem !== item.remainingSeconds) {
        item.remainingSeconds = nextRem;
      }
    });
    if (dirty) saveLocalRoutines();
  }

  // MARK: - 浏览器 / PWA 通知辅助
  function updateNotifyButton() {
    const btn = document.getElementById('btnNotifyPerm');
    if (!btn) return;
    if (typeof Notification === 'undefined') {
      btn.classList.add('hidden');
      return;
    }
    btn.classList.toggle('hidden', Notification.permission === 'granted');
  }

  function sendBrowserNotification(title, body) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    try {
      new Notification(title, { body, icon: 'icons/icon-192.png' });
    } catch (_) {}
  }

  function loadSyncConfig() {
    try {
      return JSON.parse(localStorage.getItem(SYNC_CONFIG_KEY) || '{}');
    } catch (_) {
      return {};
    }
  }

  function isSyncEnabled() {
    return Boolean(syncConfig.code && syncConfig.code.trim());
  }

  function getActiveSupabase() {
    return {
      url: ((syncConfig.url || '').trim() || DEFAULT_SUPABASE_URL).replace(/\/$/, ''),
      key: (syncConfig.key || '').trim() || DEFAULT_SUPABASE_KEY,
      code: (syncConfig.code || '').trim()
    };
  }

  function buildSupabaseHeaders(key, extra = {}) {
    const headers = { apikey: key, ...extra };
    if (key.startsWith('eyJ')) {
      headers.Authorization = `Bearer ${key}`;
    }
    return headers;
  }

  // MARK: - Supabase 免费云同步（REST API，零依赖，不包含本机周期倒计时）
  async function pushToSupabase() {
    if (!isSyncEnabled()) return { ok: false, error: '未设置同步码' };
    const { url: baseUrl, key, code } = getActiveSupabase();
    try {
      const res = await fetch(`${baseUrl}/rest/v1/focused_sync`, {
        method: 'POST',
        headers: buildSupabaseHeaders(key, {
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates'
        }),
        body: JSON.stringify({
          sync_key: code,
          payload: state,
          updated_at: new Date(state.updatedAt).toISOString()
        })
      });
      if (res.ok) {
        updateSyncBadge(true, `已同步 · ${formatTimeShort(new Date())}`);
        return { ok: true };
      }
      const errText = await res.text().catch(() => '');
      updateSyncBadge(false, `云同步失败 (${res.status})`);
      return { ok: false, error: `HTTP ${res.status}${errText ? ' · ' + errText.slice(0, 80) : ''}` };
    } catch (_) {
      updateSyncBadge(false, '离线模式（已存本地）');
      return { ok: false, error: '网络连接失败' };
    }
  }

  async function pullFromSupabase(showFeedback = false) {
    if (!isSyncEnabled()) {
      if (showFeedback) showUndoToast('当前为本地模式，点右上角 ☁️ 输入同步码即可同步', null);
      return { ok: false, error: '未设置同步码' };
    }
    const { url: baseUrl, key, code } = getActiveSupabase();
    try {
      const res = await fetch(
        `${baseUrl}/rest/v1/focused_sync?sync_key=eq.${encodeURIComponent(code)}&select=payload,updated_at`,
        {
          headers: buildSupabaseHeaders(key)
        }
      );
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status}${errText ? ' · ' + errText.slice(0, 80) : ''}`);
      }
      const rows = await res.json();
      if (rows.length > 0 && rows[0].payload) {
        const remote = rows[0].payload;
        if ((remote.updatedAt || 0) >= (state.updatedAt || 0)) {
          state = normalizeState(remote);
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
          renderAll();
        } else {
          const pushRes = await pushToSupabase();
          if (!pushRes.ok) return pushRes;
        }
      } else {
        const pushRes = await pushToSupabase();
        if (!pushRes.ok) return pushRes;
      }
      updateSyncBadge(true, `云同步正常 · ${formatTimeShort(new Date())}`);
      if (showFeedback) showUndoToast('已从云端拉取最新数据', null);
      return { ok: true };
    } catch (e) {
      updateSyncBadge(false, '同步连接失败');
      if (showFeedback) showUndoToast(`云端拉取失败：${e.message || '请检查网络或配置'}`, null);
      return { ok: false, error: e.message || '请检查网络或配置' };
    }
  }

  function updateSyncBadge(online, text) {
    const el = document.getElementById('syncBadge');
    el.textContent = text;
    el.classList.toggle('online', online);
  }

  // MARK: - 通用格式化 & 浮条提示
  const pad2 = (n) => String(n).padStart(2, '0');
  const formatTimeShort = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  const formatDateTime = (ts) => {
    const d = new Date(ts);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  };
  const formatMonthDayTime = (ts) => {
    const d = new Date(ts);
    return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  };
  const escapeHtml = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function showUndoToast(text, onUndo) {
    const toast = document.getElementById('undoToast');
    const txt = document.getElementById('undoToastText');
    const btn = document.getElementById('btnUndoAction');
    txt.textContent = text;
    ui.undoAction = onUndo;
    btn.classList.toggle('hidden', !onUndo);
    toast.classList.remove('hidden');
    clearTimeout(ui.undoTimer);
    ui.undoTimer = setTimeout(() => {
      toast.classList.add('hidden');
      ui.undoAction = null;
    }, 5000);
  }

  function showCelebrationBanner(text) {
    const el = document.getElementById('celebrationBanner');
    el.textContent = text;
    el.classList.remove('hidden');
    // 重新触发入场动画
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
    clearTimeout(ui.celebrationTimer);
    ui.celebrationTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 2200);
  }

  function spawnSparkleBurst(circleBtn) {
    if (!circleBtn) return;
    const ring = document.createElement('span');
    ring.className = 'burst-ring';
    circleBtn.appendChild(ring);
    for (let i = 0; i < 8; i++) {
      const dot = document.createElement('span');
      dot.className = 'sparkle-dot';
      const angle = (Math.PI / 4) * i;
      const dist = 20;
      dot.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
      dot.style.setProperty('--dy', `${Math.sin(angle) * dist}px`);
      dot.style.background = SPARKLE_COLORS[i % SPARKLE_COLORS.length];
      circleBtn.appendChild(dot);
    }
  }

  // MARK: - 模块 1：待办清单 + 专注常驻 + 星尘礼花完成动画
  function getCurrentTodoList() {
    return state.todo.lists.find((l) => l.id === state.todo.selectedListId) || state.todo.lists[0];
  }

  function getPinnedTodoItems() {
    const completedSet = new Set(state.todo.completedKeys);
    const seen = new Set();
    const out = [];
    for (const key of state.todo.pinnedKeys || []) {
      if (completedSet.has(key) || seen.has(key)) continue;
      seen.add(key);
      const sep = key.indexOf('||');
      if (sep < 0) continue;
      const listTitle = key.slice(0, sep);
      const text = key.slice(sep + 2);
      const list = state.todo.lists.find((l) => l.title === listTitle);
      if (!list || !list.items.includes(text)) continue;
      out.push({ listTitle, text, key });
      if (out.length >= MAX_PINNED_TODOS) break;
    }
    return out;
  }

  function isPinnedTodo(listTitle, item) {
    return (state.todo.pinnedKeys || []).includes(`${listTitle}||${item}`);
  }

  function togglePinTodo(listTitle, item) {
    const key = `${listTitle}||${item}`;
    if (state.todo.completedKeys.includes(key)) return;
    if (!Array.isArray(state.todo.pinnedKeys)) state.todo.pinnedKeys = [];
    const idx = state.todo.pinnedKeys.indexOf(key);
    if (idx >= 0) {
      state.todo.pinnedKeys.splice(idx, 1);
    } else {
      const valid = getPinnedTodoItems().map((x) => x.key);
      while (valid.length >= MAX_PINNED_TODOS) valid.shift();
      valid.push(key);
      state.todo.pinnedKeys = valid;
    }
    saveState();
    renderTodos();
  }

  function clearPinnedTodos() {
    if (!state.todo.pinnedKeys || !state.todo.pinnedKeys.length) return;
    state.todo.pinnedKeys = [];
    saveState();
    renderTodos();
  }

  function getTodayCompletedTodoCount() {
    const now = new Date();
    return state.todo.completedRecords.filter((r) => isSameDay(r.completedDate, now)).length;
  }

  function completeTodoWithCelebration(listTitle, item, triggerEl) {
    const key = `${listTitle}||${item}`;
    if (state.todo.completedKeys.includes(key) || ui.completingKeys.has(key)) return;
    ui.completingKeys.add(key);

    if (navigator.vibrate) {
      try { navigator.vibrate(18); } catch (_) {}
    }

    const rowEl = triggerEl ? triggerEl.closest('.item-row, .pinned-row') : null;
    const circleEl = rowEl ? rowEl.querySelector('.check-circle') : null;
    if (rowEl) rowEl.classList.add('completing');
    if (circleEl) {
      circleEl.classList.add('completing');
      spawnSparkleBurst(circleEl);
    }

    setTimeout(() => {
      ui.completingKeys.delete(key);
      if (!state.todo.completedKeys.includes(key)) {
        state.todo.completedKeys.push(key);
        state.todo.pinnedKeys = (state.todo.pinnedKeys || []).filter((k) => k !== key);
        state.todo.completedRecords.unshift({
          id: uid(),
          listTitle,
          item,
          completedDate: Date.now()
        });
        saveState();
        renderTodos();
        const count = getTodayCompletedTodoCount();
        showCelebrationBanner(`✨ 已完成「${item}」· 今日第 ${count} 项`);
      }
    }, 520);
  }

  function renderTodos() {
    const pinnedBox = document.getElementById('todoPinnedBar');
    const pinnedItems = getPinnedTodoItems();
    if (pinnedItems.length === 0) {
      pinnedBox.classList.add('hidden');
      pinnedBox.innerHTML = '';
    } else {
      pinnedBox.classList.remove('hidden');
      pinnedBox.innerHTML = `
        <div class="pinned-header">
          <div class="pinned-title-wrap">
            <span>📌 专注常驻</span>
            <span class="pinned-count">${pinnedItems.length}/${MAX_PINNED_TODOS}</span>
          </div>
          <button class="mini-btn" data-action="clear-pinned" title="取消全部专注常驻">全部取消</button>
        </div>
        ${pinnedItems
          .map(
            (p) => `<div class="pinned-row">
              <button class="check-circle" data-action="complete-pinned" data-list="${escapeHtml(p.listTitle)}" data-item="${escapeHtml(p.text)}" title="完成并归档"></button>
              <div class="item-body" data-action="complete-pinned" data-list="${escapeHtml(p.listTitle)}" data-item="${escapeHtml(p.text)}" style="cursor:pointer">
                <div class="item-title">${escapeHtml(p.text)}</div>
              </div>
              <button class="mini-btn" data-action="toggle-pin" data-list="${escapeHtml(p.listTitle)}" data-item="${escapeHtml(p.text)}" title="移出专注常驻">取消</button>
            </div>`
          )
          .join('')}
      `;
    }

    const select = document.getElementById('todoListSelect');
    select.innerHTML = state.todo.lists
      .map((l) => `<option value="${escapeHtml(l.id)}">${escapeHtml(l.title)}</option>`)
      .join('');
    const current = getCurrentTodoList();
    if (current) select.value = current.id;
    document.getElementById('btnDeleteList').classList.toggle('hidden', state.todo.lists.length <= 1);

    const activeBox = document.getElementById('todoActiveList');
    const completedSet = new Set(state.todo.completedKeys);
    const seen = new Set();
    const activeItems = (current ? current.items : []).filter((item) => {
      const key = `${current.title}||${item}`;
      if (completedSet.has(key) || seen.has(item)) return false;
      seen.add(item);
      return true;
    });

    if (activeItems.length === 0) {
      activeBox.innerHTML = `<div class="empty-state">${current && current.items.length ? '当前清单已全部完成！🎉' : '这个清单还没有待办项'}</div>`;
    } else {
      activeBox.innerHTML = activeItems
        .map((item) => {
          const isEditing = ui.editingTodo && ui.editingTodo.listTitle === current.title && ui.editingTodo.oldText === item;
          if (isEditing) {
            return `<div class="item-row">
              <input class="text-input flex-1" id="editTodoField" value="${escapeHtml(item)}" />
              <button class="mini-btn" data-action="cancel-todo-edit">取消</button>
              <button class="mini-btn blue" data-action="save-todo-edit">保存</button>
            </div>`;
          }
          const pinned = isPinnedTodo(current.title, item);
          return `<div class="item-row">
            <button class="check-circle" data-action="complete-todo" data-item="${escapeHtml(item)}" title="完成并归档"></button>
            <div class="item-body" data-action="complete-todo" data-item="${escapeHtml(item)}" style="cursor:pointer">
              <div class="item-title">${escapeHtml(item)}</div>
            </div>
            <div class="item-actions">
              <button class="mini-btn ${pinned ? 'pinned' : ''}" data-action="toggle-pin" data-list="${escapeHtml(current.title)}" data-item="${escapeHtml(item)}" title="${pinned ? '取消专注常驻' : '钉到专注常驻（最多 3 条）'}">📌</button>
              <button class="mini-btn" data-action="edit-todo" data-item="${escapeHtml(item)}">✏️</button>
            </div>
          </div>`;
        })
        .join('');
    }

    document.getElementById('todoArchiveCount').textContent = state.todo.completedRecords.length;
    document.getElementById('todoArchiveArrow').textContent = ui.showTodoArchive ? '▾' : '▸';
    const arcBox = document.getElementById('todoArchiveList');
    arcBox.classList.toggle('hidden', !ui.showTodoArchive);
    if (ui.showTodoArchive) {
      if (state.todo.completedRecords.length === 0) {
        arcBox.innerHTML = `<div class="empty-state">暂无已完成记录</div>`;
      } else {
        arcBox.innerHTML = state.todo.completedRecords
          .map(
            (r) => `<div class="item-row">
              <div class="item-body">
                <div class="item-title done">${escapeHtml(r.item)}</div>
                <div class="item-meta">${escapeHtml(r.listTitle)} · ${formatDateTime(r.completedDate)}</div>
              </div>
              <div class="item-actions">
                <button class="mini-btn blue" data-action="restore-todo" data-id="${r.id}">↩ 回档</button>
                <button class="mini-btn" data-action="del-todo-arc" data-id="${r.id}">🗑</button>
              </div>
            </div>`
          )
          .join('');
      }
    }
  }

  // MARK: - 模块 2：提醒事项
  function renderReminders() {
    document.getElementById('remHeaderTitle').textContent = ui.showRemArchive ? '完成归档' : '提醒事项';
    document.getElementById('btnToggleRemArchive').textContent = ui.showRemArchive
      ? '返回提醒'
      : `归档 (${state.reminders.archivedItems.length})`;
    document.getElementById('remCountBadge').textContent = ui.showRemArchive
      ? state.reminders.archivedItems.length
      : state.reminders.items.length;
    document.getElementById('remNewCard').classList.toggle('hidden', ui.showRemArchive);

    const listEl = document.getElementById('remList');
    if (ui.showRemArchive) {
      if (state.reminders.archivedItems.length === 0) {
        listEl.innerHTML = `<div class="empty-state">暂无已完成归档</div>`;
      } else {
        listEl.innerHTML = state.reminders.archivedItems
          .map(
            (r) => `<div class="item-row">
              <div class="item-body">
                <div class="item-title">${escapeHtml(r.title)}</div>
                <div class="item-meta">完成于 ${formatDateTime(r.completedAt)}</div>
              </div>
              <div class="item-actions">
                <button class="mini-btn blue" data-action="restore-rem" data-id="${r.id}">↩ 回档</button>
                <button class="mini-btn" data-action="del-rem-arc" data-id="${r.id}">🗑</button>
              </div>
            </div>`
          )
          .join('');
      }
      return;
    }

    if (state.reminders.items.length === 0) {
      listEl.innerHTML = `<div class="empty-state">没有提醒事项</div>`;
      return;
    }

    const now = Date.now();
    listEl.innerHTML = state.reminders.items
      .map((item) => {
        if (ui.editingRemId === item.id) {
          const dtVal = toLocalDateTimeInputValue(new Date(item.dueDate));
          return `<div class="card">
            <input id="editRemTitle" class="text-input" value="${escapeHtml(item.title)}" />
            <div class="row-gap mt-8">
              <input id="editRemDate" type="datetime-local" class="text-input flex-1" value="${dtVal}" />
              <select id="editRemRepeat" class="select-input small">
                ${['永不', '每天', '每周', '每月'].map((r) => `<option value="${r}" ${r === item.repeatRule ? 'selected' : ''}>${r}</option>`).join('')}
              </select>
              <button class="mini-btn" data-action="cancel-rem-edit">取消</button>
              <button class="mini-btn blue" data-action="save-rem-edit" data-id="${item.id}">保存</button>
            </div>
          </div>`;
        }
        const overdue = item.dueDate < now;
        return `<div class="item-row">
          <button class="check-circle" data-action="complete-rem" data-id="${item.id}" title="完成并归档"></button>
          <div class="item-body">
            <div class="item-title">${escapeHtml(item.title)}</div>
            <div class="item-meta ${overdue ? 'overdue' : ''}">${formatDateTime(item.dueDate)}${item.repeatRule !== '永不' ? ` · 🔁 ${item.repeatRule}` : ''}</div>
          </div>
          <div class="item-actions">
            <button class="mini-btn" data-action="edit-rem" data-id="${item.id}">✏️</button>
            <button class="mini-btn" data-action="del-rem" data-id="${item.id}">🗑</button>
          </div>
        </div>`;
      })
      .join('');
  }

  function checkDueReminders() {
    const now = Date.now();
    let changed = false;
    state.reminders.items.forEach((item) => {
      if (now < item.dueDate) return;
      const dueKey = formatDateTime(item.dueDate);
      if (item.notifiedDateKey === dueKey) return;
      item.notifiedDateKey = dueKey;
      sendBrowserNotification('提醒事项', item.title);
      showUndoToast(`🔔 提醒：${item.title}`, null);
      if (item.repeatRule && item.repeatRule !== '永不') {
        const d = new Date(item.dueDate);
        while (d.getTime() <= now) {
          if (item.repeatRule === '每天') d.setDate(d.getDate() + 1);
          else if (item.repeatRule === '每周') d.setDate(d.getDate() + 7);
          else if (item.repeatRule === '每月') d.setMonth(d.getMonth() + 1);
          else break;
        }
        item.dueDate = d.getTime();
        item.notifiedDateKey = '';
      }
      changed = true;
    });
    if (changed) {
      saveState();
      if (ui.activeTab === 'reminders') renderReminders();
    }
  }

  function toLocalDateTimeInputValue(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  // MARK: - 模块 3：周期倒计时
  function formatCountdown(secs) {
    const s = Math.max(0, Math.floor(secs));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(sec)}` : `${pad2(m)}:${pad2(sec)}`;
  }

  function renderRoutines() {
    updateNotifyButton();
    const box = document.getElementById('routineList');
    if (routines.length === 0) {
      box.innerHTML = `<div class="empty-state">暂无周期倒计时</div>`;
      return;
    }
    box.innerHTML = routines
      .map((item) => {
        const inWindow = isWithinActiveHours(item);
        const status = !item.isRunning ? '已暂停' : inWindow ? '运行中' : `时段外 · ${pad2(item.startHour)}:00 恢复`;
        return `<div class="routine-card">
          <div class="section-header" style="margin-bottom:4px">
            <div class="row-gap">
              <strong>${escapeHtml(item.title)}</strong>
              <span class="pill-tag">${item.intervalMinutes} 分钟</span>
            </div>
            <span class="small-text" style="color:${!item.isRunning ? '#6e6e73' : inWindow ? '#34c759' : '#ff9500'}">${status}</span>
          </div>
          <div class="section-header" style="margin-bottom:4px">
            <div class="routine-time">${formatCountdown(item.remainingSeconds)}</div>
            <div class="item-actions">
              <button class="mini-btn" data-action="toggle-routine" data-id="${item.id}">${item.isRunning ? '⏸' : '▶'}</button>
              <button class="mini-btn" data-action="reset-routine" data-id="${item.id}">↺</button>
              <button class="mini-btn" data-action="del-routine" data-id="${item.id}">🗑</button>
            </div>
          </div>
          <div class="muted small-text">${item.activeHoursEnabled ? `执行时段：${pad2(item.startHour)}:00 – ${pad2(item.endHour)}:00` : '执行时段：全天'}</div>
        </div>`;
      })
      .join('');
  }

  // MARK: - 模块 4：支出统计
  function parseAmount(raw) {
    const half = String(raw)
      .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
      .replace(/。/g, '.')
      .replace(/[，,¥￥$\s]/g, '');
    const val = parseFloat(half);
    return Number.isFinite(val) && val > 0 ? val : null;
  }

  function isSameDay(ts, ref) {
    const d = new Date(ts);
    return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth() && d.getDate() === ref.getDate();
  }

  function isSameMonth(ts, ref) {
    const d = new Date(ts);
    return d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth();
  }

  function buildFeedbackText(list, label) {
    if (!list.length) return `${label}暂无支出记录。`;
    const total = list.reduce((a, b) => a + b.amount, 0);
    const byCat = {};
    list.forEach((r) => (byCat[r.category] = (byCat[r.category] || 0) + r.amount));
    const top = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0];
    return `${label}共 ${list.length} 笔，合计 ¥${total.toFixed(2)}。最大分类「${top[0]}」（¥${top[1].toFixed(2)}，占 ${Math.round((top[1] / total) * 100)}%）。`;
  }

  function renderExpenses() {
    const now = new Date();
    const records = state.expenses.records;
    const todayRecs = records.filter((r) => isSameDay(r.date, now));
    const monthRecs = records.filter((r) => isSameMonth(r.date, now));
    const todayTotal = todayRecs.reduce((a, b) => a + b.amount, 0);
    const monthTotal = monthRecs.reduce((a, b) => a + b.amount, 0);

    document.getElementById('expTodayTotal').textContent = `¥${todayTotal.toFixed(2)}`;
    document.getElementById('expMonthTotal').textContent = `¥${monthTotal.toFixed(2)}`;

    document.getElementById('expCategoryPills').innerHTML = CATEGORIES.map(
      (cat) => `<button class="cat-pill ${cat === ui.selectedCategory ? 'active' : ''}" data-cat="${cat}">${cat}</button>`
    ).join('');

    document.getElementById('btnExportCSV').classList.toggle('hidden', ui.expSubTab !== 'table');
    document.getElementById('expSubDetail').classList.toggle('hidden', ui.expSubTab !== 'detail');
    document.getElementById('expSubFeedback').classList.toggle('hidden', ui.expSubTab !== 'feedback');
    document.getElementById('expSubTable').classList.toggle('hidden', ui.expSubTab !== 'table');

    const breakdownBox = document.getElementById('expBreakdown');
    if (monthTotal > 0) {
      const rows = CATEGORIES.map((cat) => {
        const sum = monthRecs.filter((r) => r.category === cat).reduce((a, b) => a + b.amount, 0);
        return { cat, sum, ratio: sum / monthTotal };
      })
        .filter((x) => x.sum > 0)
        .sort((a, b) => b.sum - a.sum);
      breakdownBox.innerHTML = rows
        .map(
          (x) => `<div class="breakdown-row">
            <span style="width:32px">${x.cat}</span>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.max(4, x.ratio * 100)}%"></div></div>
            <span class="muted" style="width:82px;text-align:right">¥${Math.round(x.sum)} (${Math.round(x.ratio * 100)}%)</span>
          </div>`
        )
        .join('');
    } else {
      breakdownBox.innerHTML = '';
    }

    const expList = document.getElementById('expList');
    if (!records.length) {
      expList.innerHTML = `<div class="empty-state">还没有支出记录，先记一笔吧</div>`;
    } else {
      expList.innerHTML = records
        .map((rec) => {
          if (ui.editingExpId === rec.id) {
            return `<div class="card">
              <div class="row-gap">
                <input id="editExpTitle" class="text-input flex-1" value="${escapeHtml(rec.title)}" />
                <input id="editExpAmount" inputmode="decimal" class="text-input width-96" value="${rec.amount.toFixed(2)}" />
              </div>
              <div class="row-gap mt-8">
                <select id="editExpCat" class="select-input small flex-1">
                  ${CATEGORIES.map((c) => `<option value="${c}" ${c === rec.category ? 'selected' : ''}>${c}</option>`).join('')}
                </select>
                <button class="mini-btn" data-action="cancel-exp-edit">取消</button>
                <button class="mini-btn blue" data-action="save-exp-edit" data-id="${rec.id}">保存</button>
              </div>
            </div>`;
          }
          return `<div class="item-row">
            <span class="pill-tag warm">${escapeHtml(rec.category)}</span>
            <div class="item-body">
              <div class="item-title">${escapeHtml(rec.title)}</div>
              <div class="item-meta">${formatMonthDayTime(rec.date)}</div>
            </div>
            <strong style="font-variant-numeric:tabular-nums">-¥${rec.amount.toFixed(2)}</strong>
            <div class="item-actions">
              <button class="mini-btn" data-action="edit-exp" data-id="${rec.id}">✏️</button>
              <button class="mini-btn" data-action="del-exp" data-id="${rec.id}">🗑</button>
            </div>
          </div>`;
        })
        .join('');
    }

    document.getElementById('expFeedbackCards').innerHTML = `
      <div class="card">
        <strong>☀️ 日反馈（实时）</strong>
        <p class="small-text" style="margin:6px 0 0">${buildFeedbackText(todayRecs, '今日')}</p>
      </div>
      <div class="card">
        <strong>📅 月反馈（实时）</strong>
        <p class="small-text" style="margin:6px 0 0">${buildFeedbackText(monthRecs, '本月')}</p>
      </div>
    `;

    const totalAll = records.reduce((a, b) => a + b.amount, 0);
    document.getElementById('expTableContainer').innerHTML = `
      <table class="exp-table">
        <thead><tr><th>日期</th><th>项目</th><th>分类</th><th class="num">金额</th></tr></thead>
        <tbody>
          ${records
            .map(
              (r) => `<tr>
                <td>${formatMonthDayTime(r.date).slice(0, 5)}</td>
                <td>${escapeHtml(r.title)}</td>
                <td>${escapeHtml(r.category)}</td>
                <td class="num">¥${r.amount.toFixed(2)}</td>
              </tr>`
            )
            .join('')}
          <tr style="font-weight:700;background:rgba(0,0,0,0.03)">
            <td colspan="3">合计 (${records.length} 笔)</td>
            <td class="num">¥${totalAll.toFixed(2)}</td>
          </tr>
        </tbody>
      </table>
    `;
  }

  function renderAll() {
    renderTodos();
    renderReminders();
    renderRoutines();
    renderExpenses();
  }

  // MARK: - 移动端输入框「收起键盘 ↓」浮钮
  function bindKeyboardDismiss() {
    const btn = document.getElementById('btnDismissKeyboard');
    if (!btn) return;
    const isTextInput = (el) => {
      if (!el) return false;
      const tag = el.tagName;
      if (tag === 'TEXTAREA') return true;
      if (tag === 'INPUT') {
        const t = (el.type || 'text').toLowerCase();
        return !['checkbox', 'radio', 'file', 'button', 'submit', 'hidden'].includes(t);
      }
      return false;
    };

    const updatePos = () => {
      const focused = isTextInput(document.activeElement);
      btn.classList.toggle('hidden', !focused);
      if (!focused) return;
      if (window.visualViewport) {
        const offsetBottom = Math.max(0, window.innerHeight - window.visualViewport.height - window.visualViewport.offsetTop);
        btn.style.bottom = `${offsetBottom + 12}px`;
      } else {
        btn.style.bottom = '14px';
      }
    };

    document.addEventListener('focusin', updatePos);
    document.addEventListener('focusout', () => setTimeout(updatePos, 80));
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', updatePos);
      window.visualViewport.addEventListener('scroll', updatePos);
    }
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
      btn.classList.add('hidden');
    });
  }

  // MARK: - 初始化 DOM & 事件绑定
  function initHoursSelects() {
    const opts = Array.from({ length: 24 }, (_, h) => `<option value="${h}">${pad2(h)}:00</option>`).join('');
    const s = document.getElementById('newRoutineStart');
    const e = document.getElementById('newRoutineEnd');
    s.innerHTML = opts;
    e.innerHTML = opts;
    s.value = '9';
    e.value = '21';

    const defaultDue = new Date(Date.now() + 3600 * 1000);
    document.getElementById('newRemDate').value = toLocalDateTimeInputValue(defaultDue);
  }

  function bindEvents() {
    const titles = { todo: '待办清单', reminders: '提醒事项', routine: '周期倒计时', expense: '支出统计' };
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.tab;
        ui.activeTab = tab;
        document.getElementById('pageTitle').textContent = titles[tab];
        document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tab}`));
      });
    });

    document.getElementById('btnRefresh').addEventListener('click', () => pullFromSupabase(true));
    document.getElementById('btnNotifyPerm').addEventListener('click', async () => {
      if (typeof Notification === 'undefined') return;
      try {
        const perm = await Notification.requestPermission();
        updateNotifyButton();
        if (perm === 'granted') showUndoToast('已开启浏览器提醒通知', null);
      } catch (_) {}
    });

    document.getElementById('btnSyncModal').addEventListener('click', () => {
      document.getElementById('syncSupabaseUrl').value = syncConfig.url || '';
      document.getElementById('syncSupabaseKey').value = syncConfig.key || '';
      document.getElementById('syncCodeInput').value = syncConfig.code || '';
      document.getElementById('syncModalMsg').textContent = '';
      document.getElementById('syncModal').classList.remove('hidden');
    });
    document.getElementById('btnCloseSyncModal').addEventListener('click', () => {
      document.getElementById('syncModal').classList.add('hidden');
    });
    document.getElementById('btnSaveSyncConfig').addEventListener('click', async () => {
      const url = document.getElementById('syncSupabaseUrl').value.trim();
      const key = document.getElementById('syncSupabaseKey').value.trim();
      const code = document.getElementById('syncCodeInput').value.trim();
      const msgEl = document.getElementById('syncModalMsg');
      if (!code) {
        msgEl.textContent = '请先输入一个自定义同步码（例如 focused-my-2026）';
        return;
      }
      syncConfig = { url, key, code };
      localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(syncConfig));
      msgEl.textContent = '正在连接云端同步…';
      const result = await pullFromSupabase(false);
      if (result && result.ok) {
        msgEl.textContent = '✅ 已保存并完成同步！';
      } else {
        msgEl.textContent = `❌ 同步失败：${(result && result.error) || '请确认已在 Supabase 执行建表 SQL'}`;
      }
    });
    document.getElementById('btnDisableSync').addEventListener('click', () => {
      syncConfig = {};
      localStorage.removeItem(SYNC_CONFIG_KEY);
      updateSyncBadge(false, '本地存储模式');
      document.getElementById('syncModal').classList.add('hidden');
    });

    document.getElementById('btnExportBackup').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({ ...state, routines }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `Focused_Backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
    });
    document.getElementById('fileImportBackup').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const imported = JSON.parse(reader.result);
          state = normalizeState(imported);
          if (Array.isArray(imported.routines)) {
            routines = imported.routines;
            saveLocalRoutines();
            reconcileRoutines(false);
          }
          saveState();
          renderAll();
          document.getElementById('syncModal').classList.add('hidden');
          showUndoToast('已成功导入 JSON 备份', null);
        } catch (_) {
          document.getElementById('syncModalMsg').textContent = 'JSON 文件格式无效';
        }
      };
      reader.readAsText(file);
    });

    document.getElementById('btnUndoAction').addEventListener('click', () => {
      if (ui.undoAction) {
        ui.undoAction();
        ui.undoAction = null;
        document.getElementById('undoToast').classList.add('hidden');
      }
    });

    document.getElementById('todoListSelect').addEventListener('change', (e) => {
      state.todo.selectedListId = e.target.value;
      saveState(false);
      renderTodos();
    });
    document.getElementById('btnNewList').addEventListener('click', () => {
      document.getElementById('newListBar').classList.toggle('hidden');
    });
    document.getElementById('btnCreateListCancel').addEventListener('click', () => {
      document.getElementById('newListBar').classList.add('hidden');
    });
    document.getElementById('btnCreateListConfirm').addEventListener('click', () => {
      const title = document.getElementById('newListInput').value.trim();
      if (!title) return;
      const list = { id: uid(), title, items: [] };
      state.todo.lists.push(list);
      state.todo.selectedListId = list.id;
      document.getElementById('newListInput').value = '';
      document.getElementById('newListBar').classList.add('hidden');
      saveState();
      renderTodos();
    });
    document.getElementById('btnDeleteList').addEventListener('click', () => {
      if (state.todo.lists.length <= 1) return;
      const cur = getCurrentTodoList();
      const prefix = `${cur.title}||`;
      state.todo.pinnedKeys = (state.todo.pinnedKeys || []).filter((k) => !k.startsWith(prefix));
      state.todo.lists = state.todo.lists.filter((l) => l.id !== cur.id);
      state.todo.selectedListId = state.todo.lists[0].id;
      saveState();
      renderTodos();
    });

    const addTodo = () => {
      const inp = document.getElementById('newTodoInput');
      const text = inp.value.trim();
      const cur = getCurrentTodoList();
      if (!text || !cur) return;
      const key = `${cur.title}||${text}`;
      state.todo.completedKeys = state.todo.completedKeys.filter((k) => k !== key);
      cur.items.push(text);
      inp.value = '';
      saveState();
      renderTodos();
    };
    document.getElementById('btnAddTodo').addEventListener('click', addTodo);
    document.getElementById('newTodoInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') addTodo(); });
    document.getElementById('btnToggleTodoArchive').addEventListener('click', () => {
      ui.showTodoArchive = !ui.showTodoArchive;
      renderTodos();
    });

    document.getElementById('btnToggleRemArchive').addEventListener('click', () => {
      ui.showRemArchive = !ui.showRemArchive;
      renderReminders();
    });
    const addReminder = () => {
      const titleInp = document.getElementById('newRemTitle');
      const title = titleInp.value.trim();
      if (!title) return;
      const dateStr = document.getElementById('newRemDate').value;
      const dueDate = dateStr ? new Date(dateStr).getTime() : Date.now() + 3600000;
      const repeatRule = document.getElementById('newRemRepeat').value;
      state.reminders.items.push({ id: uid(), title, dueDate, repeatRule, notifiedDateKey: '' });
      state.reminders.items.sort((a, b) => a.dueDate - b.dueDate);
      titleInp.value = '';
      saveState();
      renderReminders();
    };
    document.getElementById('btnAddRem').addEventListener('click', addReminder);
    document.getElementById('newRemTitle').addEventListener('keydown', (e) => { if (e.key === 'Enter') addReminder(); });

    document.getElementById('btnAddRoutine').addEventListener('click', () => {
      const title = document.getElementById('newRoutineTitle').value.trim();
      const mins = Math.max(1, parseInt(document.getElementById('newRoutineMins').value, 10) || 45);
      if (!title) return;
      const item = {
        id: uid(),
        title,
        intervalMinutes: mins,
        startHour: parseInt(document.getElementById('newRoutineStart').value, 10),
        endHour: parseInt(document.getElementById('newRoutineEnd').value, 10),
        remainingSeconds: mins * 60,
        isRunning: true,
        activeHoursEnabled: document.getElementById('newRoutineActiveHours').checked,
        nextFireDate: null
      };
      item.nextFireDate = adjustIntoActiveWindow(Date.now() + mins * 60000, item);
      routines.push(item);
      saveLocalRoutines();
      renderRoutines();
    });

    document.getElementById('expCategoryPills').addEventListener('click', (e) => {
      const cat = e.target.dataset.cat;
      if (cat) {
        ui.selectedCategory = cat;
        renderExpenses();
      }
    });
    const addExpense = () => {
      const tInp = document.getElementById('expTitleInput');
      const aInp = document.getElementById('expAmountInput');
      const title = tInp.value.trim();
      const amount = parseAmount(aInp.value);
      if (!title) return showUndoToast('请输入支出项目名称', null);
      if (!amount) return showUndoToast('请输入有效金额（例如 12.5）', null);
      state.expenses.records.unshift({
        id: uid(),
        title,
        amount,
        category: ui.selectedCategory,
        date: Date.now()
      });
      tInp.value = '';
      aInp.value = '';
      saveState();
      renderExpenses();
    };
    document.getElementById('btnAddExpense').addEventListener('click', addExpense);
    document.getElementById('expAmountInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') addExpense(); });

    document.querySelectorAll('.subtab').forEach((btn) => {
      btn.addEventListener('click', () => {
        ui.expSubTab = btn.dataset.exptab;
        document.querySelectorAll('.subtab').forEach((b) => b.classList.toggle('active', b === btn));
        renderExpenses();
      });
    });

    document.getElementById('btnExportCSV').addEventListener('click', () => {
      const lines = ['日期,项目,分类,金额'];
      state.expenses.records.forEach((r) => {
        lines.push(`${formatDateTime(r.date)},"${r.title.replace(/"/g, '""')}","${r.category}",${r.amount.toFixed(2)}`);
      });
      const total = state.expenses.records.reduce((a, b) => a + b.amount, 0);
      lines.push(`合计,,${state.expenses.records.length}笔,${total.toFixed(2)}`);
      const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'Focused支出明细.csv';
      a.click();
    });

    // 全局列表事件委托
    document.querySelector('.content').addEventListener('click', (e) => {
      const target = e.target.closest('[data-action]');
      if (!target) return;
      const action = target.dataset.action;
      const id = target.dataset.id;
      const item = target.dataset.item;
      const listTitle = target.dataset.list;
      const curList = getCurrentTodoList();

      if (action === 'complete-todo' && curList) {
        completeTodoWithCelebration(curList.title, item, target);
      } else if (action === 'complete-pinned' && listTitle) {
        completeTodoWithCelebration(listTitle, item, target);
      } else if (action === 'toggle-pin' && listTitle) {
        togglePinTodo(listTitle, item);
      } else if (action === 'clear-pinned') {
        clearPinnedTodos();
      } else if (action === 'edit-todo' && curList) {
        ui.editingTodo = { listTitle: curList.title, oldText: item };
        renderTodos();
      } else if (action === 'cancel-todo-edit') {
        ui.editingTodo = null;
        renderTodos();
      } else if (action === 'save-todo-edit' && curList && ui.editingTodo) {
        const val = document.getElementById('editTodoField').value.trim();
        if (val) {
          const oldKey = `${curList.title}||${ui.editingTodo.oldText}`;
          const newKey = `${curList.title}||${val}`;
          curList.items = curList.items.map((x) => (x === ui.editingTodo.oldText ? val : x));
          state.todo.completedKeys = state.todo.completedKeys.filter((k) => k !== newKey);
          state.todo.pinnedKeys = (state.todo.pinnedKeys || []).map((k) => (k === oldKey ? newKey : k));
        }
        ui.editingTodo = null;
        saveState();
        renderTodos();
      } else if (action === 'restore-todo') {
        const rec = state.todo.completedRecords.find((r) => r.id === id);
        if (rec) {
          state.todo.completedKeys = state.todo.completedKeys.filter((k) => k !== `${rec.listTitle}||${rec.item}`);
          state.todo.completedRecords = state.todo.completedRecords.filter(
            (r) => !(r.id === id || (r.listTitle === rec.listTitle && r.item === rec.item))
          );
          const list = state.todo.lists.find((l) => l.title === rec.listTitle);
          if (list && !list.items.includes(rec.item)) list.items.push(rec.item);
          saveState();
          renderTodos();
        }
      } else if (action === 'del-todo-arc') {
        state.todo.completedRecords = state.todo.completedRecords.filter((r) => r.id !== id);
        saveState();
        renderTodos();
      } else if (action === 'complete-rem') {
        const idx = state.reminders.items.findIndex((r) => r.id === id);
        if (idx >= 0) {
          const done = state.reminders.items.splice(idx, 1)[0];
          const arc = { id: uid(), title: done.title, dueDate: done.dueDate, repeatRule: done.repeatRule, completedAt: Date.now() };
          state.reminders.archivedItems.unshift(arc);
          saveState();
          renderReminders();
          showUndoToast(`已归档「${done.title}」`, () => {
            state.reminders.archivedItems = state.reminders.archivedItems.filter((a) => a.id !== arc.id);
            state.reminders.items.push(done);
            state.reminders.items.sort((a, b) => a.dueDate - b.dueDate);
            saveState();
            renderReminders();
          });
        }
      } else if (action === 'restore-rem') {
        const idx = state.reminders.archivedItems.findIndex((r) => r.id === id);
        if (idx >= 0) {
          const arc = state.reminders.archivedItems.splice(idx, 1)[0];
          state.reminders.items.push({ id: uid(), title: arc.title, dueDate: arc.dueDate, repeatRule: arc.repeatRule, notifiedDateKey: '' });
          state.reminders.items.sort((a, b) => a.dueDate - b.dueDate);
          saveState();
          renderReminders();
        }
      } else if (action === 'del-rem') {
        state.reminders.items = state.reminders.items.filter((r) => r.id !== id);
        saveState();
        renderReminders();
      } else if (action === 'del-rem-arc') {
        state.reminders.archivedItems = state.reminders.archivedItems.filter((r) => r.id !== id);
        saveState();
        renderReminders();
      } else if (action === 'edit-rem') {
        ui.editingRemId = id;
        renderReminders();
      } else if (action === 'cancel-rem-edit') {
        ui.editingRemId = null;
        renderReminders();
      } else if (action === 'save-rem-edit') {
        const r = state.reminders.items.find((x) => x.id === id);
        if (r) {
          const t = document.getElementById('editRemTitle').value.trim();
          const d = document.getElementById('editRemDate').value;
          if (t) r.title = t;
          if (d) r.dueDate = new Date(d).getTime();
          r.repeatRule = document.getElementById('editRemRepeat').value;
          r.notifiedDateKey = '';
          state.reminders.items.sort((a, b) => a.dueDate - b.dueDate);
        }
        ui.editingRemId = null;
        saveState();
        renderReminders();
      } else if (action === 'toggle-routine') {
        const r = routines.find((x) => x.id === id);
        if (r) {
          if (r.isRunning) {
            reconcileRoutines(false);
            r.isRunning = false;
            r.nextFireDate = null;
          } else {
            r.isRunning = true;
            const remMs = Math.max(1, r.remainingSeconds || r.intervalMinutes * 60) * 1000;
            r.nextFireDate = adjustIntoActiveWindow(Date.now() + remMs, r);
          }
          saveLocalRoutines();
          renderRoutines();
        }
      } else if (action === 'reset-routine') {
        const r = routines.find((x) => x.id === id);
        if (r) {
          r.remainingSeconds = r.intervalMinutes * 60;
          r.nextFireDate = r.isRunning ? adjustIntoActiveWindow(Date.now() + r.intervalMinutes * 60000, r) : null;
          saveLocalRoutines();
          renderRoutines();
        }
      } else if (action === 'del-routine') {
        routines = routines.filter((x) => x.id !== id);
        saveLocalRoutines();
        renderRoutines();
      } else if (action === 'edit-exp') {
        ui.editingExpId = id;
        renderExpenses();
      } else if (action === 'cancel-exp-edit') {
        ui.editingExpId = null;
        renderExpenses();
      } else if (action === 'save-exp-edit') {
        const rec = state.expenses.records.find((x) => x.id === id);
        if (rec) {
          const t = document.getElementById('editExpTitle').value.trim();
          const a = parseAmount(document.getElementById('editExpAmount').value);
          if (t && a) {
            rec.title = t;
            rec.amount = a;
            rec.category = document.getElementById('editExpCat').value;
          }
        }
        ui.editingExpId = null;
        saveState();
        renderExpenses();
      } else if (action === 'del-exp') {
        const idx = state.expenses.records.findIndex((x) => x.id === id);
        if (idx >= 0) {
          const removed = state.expenses.records.splice(idx, 1)[0];
          saveState();
          renderExpenses();
          showUndoToast(`已删除「${removed.title}」¥${removed.amount.toFixed(2)}`, () => {
            state.expenses.records.splice(Math.min(idx, state.expenses.records.length), 0, removed);
            saveState();
            renderExpenses();
          });
        }
      }
    });
  }

  // 每秒按真实墙钟对齐本机周期倒计时 + 检测到期提醒
  setInterval(() => {
    reconcileRoutines(true);
    if (ui.activeTab === 'routine') renderRoutines();
  }, 1000);

  setInterval(() => {
    checkDueReminders();
  }, 15000);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      reconcileRoutines(true);
      checkDueReminders();
      if (ui.activeTab === 'routine') renderRoutines();
      if (isSyncEnabled()) pullFromSupabase(false);
    }
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  initHoursSelects();
  bindKeyboardDismiss();
  bindEvents();
  reconcileRoutines(false);
  checkDueReminders();
  renderAll();
  if (isSyncEnabled()) {
    updateSyncBadge(true, '正在连接云同步…');
    pullFromSupabase(false);
  }
})();
