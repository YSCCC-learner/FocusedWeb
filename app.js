(() => {
  'use strict';

  const STORAGE_KEY = 'FocusedPWA_StateV1';
  const SYNC_CONFIG_KEY = 'FocusedPWA_SyncConfigV1';
  const CATEGORIES = ['餐饮', '交通', '购物', '娱乐', '学习', '其他'];

  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

  const defaultState = () => ({
    updatedAt: Date.now(),
    todo: {
      lists: [{ id: 'default-list', title: '日常待办', items: [] }],
      selectedListId: 'default-list',
      completedKeys: [],
      completedRecords: []
    },
    reminders: {
      items: [],
      archivedItems: []
    },
    routines: [
      {
        id: 'default-water',
        title: '喝水',
        intervalMinutes: 45,
        startHour: 9,
        endHour: 21,
        remainingSeconds: 45 * 60,
        isRunning: true,
        activeHoursEnabled: true
      }
    ],
    expenses: {
      records: [],
      reports: []
    }
  });

  let state = loadState();
  let syncConfig = loadSyncConfig();
  let ui = {
    activeTab: 'todo',
    showTodoArchive: false,
    editingTodo: null, // { listTitle, oldText }
    showRemArchive: false,
    editingRemId: null,
    selectedCategory: '餐饮',
    expSubTab: 'detail',
    editingExpId: null,
    undoAction: null,
    undoTimer: null
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return Object.assign(defaultState(), parsed);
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

  function loadSyncConfig() {
    try {
      return JSON.parse(localStorage.getItem(SYNC_CONFIG_KEY) || '{}');
    } catch (_) {
      return {};
    }
  }

  function isSyncEnabled() {
    return Boolean(syncConfig.url && syncConfig.key && syncConfig.code);
  }

  // MARK: - Supabase 免费云同步（REST API，零依赖）
  async function pushToSupabase() {
    if (!isSyncEnabled()) return;
    const baseUrl = syncConfig.url.replace(/\/$/, '');
    try {
      const res = await fetch(`${baseUrl}/rest/v1/focused_sync`, {
        method: 'POST',
        headers: {
          apikey: syncConfig.key,
          Authorization: `Bearer ${syncConfig.key}`,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates'
        },
        body: JSON.stringify({
          sync_key: syncConfig.code,
          payload: state,
          updated_at: new Date(state.updatedAt).toISOString()
        })
      });
      if (res.ok) {
        updateSyncBadge(true, `已同步 · ${formatTimeShort(new Date())}`);
      } else {
        updateSyncBadge(false, '云同步失败（请检查配置）');
      }
    } catch (_) {
      updateSyncBadge(false, '离线模式（已存本地）');
    }
  }

  async function pullFromSupabase(showFeedback = false) {
    if (!isSyncEnabled()) {
      if (showFeedback) showUndoToast('当前为本地模式，点右上角 ☁️ 可开启云同步', null);
      return;
    }
    const baseUrl = syncConfig.url.replace(/\/$/, '');
    try {
      const res = await fetch(
        `${baseUrl}/rest/v1/focused_sync?sync_key=eq.${encodeURIComponent(syncConfig.code)}&select=payload,updated_at`,
        {
          headers: {
            apikey: syncConfig.key,
            Authorization: `Bearer ${syncConfig.key}`
          }
        }
      );
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const rows = await res.json();
      if (rows.length > 0 && rows[0].payload) {
        const remote = rows[0].payload;
        if ((remote.updatedAt || 0) >= (state.updatedAt || 0)) {
          state = Object.assign(defaultState(), remote);
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
          renderAll();
        } else {
          await pushToSupabase();
        }
      } else {
        await pushToSupabase();
      }
      updateSyncBadge(true, `云同步正常 · ${formatTimeShort(new Date())}`);
      if (showFeedback) showUndoToast('已从云端拉取最新数据', null);
    } catch (e) {
      updateSyncBadge(false, '同步连接失败');
      if (showFeedback) showUndoToast('云端拉取失败，请检查网络或配置', null);
    }
  }

  function updateSyncBadge(online, text) {
    const el = document.getElementById('syncBadge');
    el.textContent = text;
    el.classList.toggle('online', online);
  }

  // MARK: - 通用格式化 & 5 秒撤销浮条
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

  // MARK: - 模块 1：待办清单
  function getCurrentTodoList() {
    return state.todo.lists.find((l) => l.id === state.todo.selectedListId) || state.todo.lists[0];
  }

  function renderTodos() {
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
          return `<div class="item-row">
            <button class="check-circle" data-action="complete-todo" data-item="${escapeHtml(item)}" title="完成并归档"></button>
            <div class="item-body" data-action="complete-todo" data-item="${escapeHtml(item)}" style="cursor:pointer">
              <div class="item-title">${escapeHtml(item)}</div>
            </div>
            <div class="item-actions">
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

  function toLocalDateTimeInputValue(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  // MARK: - 模块 3：周期倒计时
  function isWithinActiveHours(item, now = new Date()) {
    if (!item.activeHoursEnabled) return true;
    const h = now.getHours();
    if (item.startHour === item.endHour) return true;
    if (item.startHour < item.endHour) return h >= item.startHour && h < item.endHour;
    return h >= item.startHour || h < item.endHour;
  }

  function formatCountdown(secs) {
    const s = Math.max(0, Math.floor(secs));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(sec)}` : `${pad2(m)}:${pad2(sec)}`;
  }

  function renderRoutines() {
    const box = document.getElementById('routineList');
    if (state.routines.length === 0) {
      box.innerHTML = `<div class="empty-state">暂无周期倒计时</div>`;
      return;
    }
    box.innerHTML = state.routines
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

    // 明细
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

    // 反馈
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

    // 表格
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
    // 底部 Tab 切换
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

    // 顶部刷新 & 同步弹窗
    document.getElementById('btnRefresh').addEventListener('click', () => pullFromSupabase(true));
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
      if (!url || !key || !code) {
        document.getElementById('syncModalMsg').textContent = '请填完整 URL、Anon Key 和同步码';
        return;
      }
      syncConfig = { url, key, code };
      localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(syncConfig));
      document.getElementById('syncModalMsg').textContent = '正在连接云端同步…';
      await pullFromSupabase(false);
      document.getElementById('syncModalMsg').textContent = '已保存并完成同步！';
    });
    document.getElementById('btnDisableSync').addEventListener('click', () => {
      syncConfig = {};
      localStorage.removeItem(SYNC_CONFIG_KEY);
      updateSyncBadge(false, '本地存储模式');
      document.getElementById('syncModal').classList.add('hidden');
    });

    // 备份导入导出
    document.getElementById('btnExportBackup').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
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
          state = Object.assign(defaultState(), imported);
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

    // 撤销按钮
    document.getElementById('btnUndoAction').addEventListener('click', () => {
      if (ui.undoAction) {
        ui.undoAction();
        ui.undoAction = null;
        document.getElementById('undoToast').classList.add('hidden');
      }
    });

    // 待办事件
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

    // 提醒事项事件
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
      state.reminders.items.push({ id: uid(), title, dueDate, repeatRule });
      state.reminders.items.sort((a, b) => a.dueDate - b.dueDate);
      titleInp.value = '';
      saveState();
      renderReminders();
    };
    document.getElementById('btnAddRem').addEventListener('click', addReminder);
    document.getElementById('newRemTitle').addEventListener('keydown', (e) => { if (e.key === 'Enter') addReminder(); });

    // 周期倒计时事件
    document.getElementById('btnAddRoutine').addEventListener('click', () => {
      const title = document.getElementById('newRoutineTitle').value.trim();
      const mins = Math.max(1, parseInt(document.getElementById('newRoutineMins').value, 10) || 45);
      if (!title) return;
      state.routines.push({
        id: uid(),
        title,
        intervalMinutes: mins,
        startHour: parseInt(document.getElementById('newRoutineStart').value, 10),
        endHour: parseInt(document.getElementById('newRoutineEnd').value, 10),
        remainingSeconds: mins * 60,
        isRunning: true,
        activeHoursEnabled: document.getElementById('newRoutineActiveHours').checked
      });
      saveState();
      renderRoutines();
    });

    // 支出统计事件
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
      const curList = getCurrentTodoList();

      if (action === 'complete-todo' && curList) {
        const key = `${curList.title}||${item}`;
        if (!state.todo.completedKeys.includes(key)) {
          state.todo.completedKeys.push(key);
          state.todo.completedRecords.unshift({ id: uid(), listTitle: curList.title, item, completedDate: Date.now() });
          saveState();
          renderTodos();
        }
      } else if (action === 'edit-todo' && curList) {
        ui.editingTodo = { listTitle: curList.title, oldText: item };
        renderTodos();
      } else if (action === 'cancel-todo-edit') {
        ui.editingTodo = null;
        renderTodos();
      } else if (action === 'save-todo-edit' && curList && ui.editingTodo) {
        const val = document.getElementById('editTodoField').value.trim();
        if (val) {
          curList.items = curList.items.map((x) => (x === ui.editingTodo.oldText ? val : x));
          state.todo.completedKeys = state.todo.completedKeys.filter((k) => k !== `${curList.title}||${val}`);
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
          state.reminders.items.push({ id: uid(), title: arc.title, dueDate: arc.dueDate, repeatRule: arc.repeatRule });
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
          state.reminders.items.sort((a, b) => a.dueDate - b.dueDate);
        }
        ui.editingRemId = null;
        saveState();
        renderReminders();
      } else if (action === 'toggle-routine') {
        const r = state.routines.find((x) => x.id === id);
        if (r) { r.isRunning = !r.isRunning; saveState(); renderRoutines(); }
      } else if (action === 'reset-routine') {
        const r = state.routines.find((x) => x.id === id);
        if (r) { r.remainingSeconds = r.intervalMinutes * 60; saveState(); renderRoutines(); }
      } else if (action === 'del-routine') {
        state.routines = state.routines.filter((x) => x.id !== id);
        saveState();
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

  // 每秒驱动周期倒计时
  setInterval(() => {
    let changed = false;
    const now = new Date();
    state.routines.forEach((item) => {
      if (!item.isRunning || !isWithinActiveHours(item, now)) return;
      item.remainingSeconds -= 1;
      changed = true;
      if (item.remainingSeconds <= 0) {
        item.remainingSeconds = item.intervalMinutes * 60;
        showUndoToast(`⏰ 已满 ${item.intervalMinutes} 分钟，该「${item.title}」了！`, null);
      }
    });
    if (changed && ui.activeTab === 'routine') renderRoutines();
  }, 1000);

  // 注册 Service Worker（支持 iOS/Windows 离线与安装到主屏幕）
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  initHoursSelects();
  bindEvents();
  renderAll();
  if (isSyncEnabled()) {
    updateSyncBadge(true, '正在连接云同步…');
    pullFromSupabase(false);
  }
})();
