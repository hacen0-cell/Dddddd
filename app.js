// ==================== Database ====================
const DB_NAME = 'grit-habits';
const DB_VERSION = 1;
let db = null;

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains('habits')) {
        const store = database.createObjectStore('habits', { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt');
      }
      if (!database.objectStoreNames.contains('completions')) {
        const store = database.createObjectStore('completions', { keyPath: 'id' });
        store.createIndex('habitId', 'habitId');
        store.createIndex('date', 'date');
        store.createIndex('habitDate', ['habitId', 'date'], { unique: true });
      }
    };
    request.onsuccess = (e) => {
      db = e.target.result;
      resolve(db);
    };
    request.onerror = (e) => reject(e.target.error);
  });
}

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// Habits CRUD
async function getAllHabits() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('habits', 'readonly');
    const store = tx.objectStore('habits');
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function saveHabit(habit) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('habits', 'readwrite');
    const store = tx.objectStore('habits');
    const req = store.put(habit);
    req.onsuccess = () => resolve(habit);
    req.onerror = () => reject(req.error);
  });
}

async function deleteHabit(id) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['habits', 'completions'], 'readwrite');
    tx.objectStore('habits').delete(id);
    const index = tx.objectStore('completions').index('habitId');
    const req = index.getAllKeys(id);
    req.onsuccess = () => {
      req.result.forEach(key => tx.objectStore('completions').delete(key));
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Completions
async function getCompletionsForDate(dateStr) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('completions', 'readonly');
    const index = tx.objectStore('completions').index('date');
    const req = index.getAll(dateStr);
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function getCompletionsForHabit(habitId) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('completions', 'readonly');
    const index = tx.objectStore('completions').index('habitId');
    const req = index.getAll(habitId);
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function toggleCompletion(habitId, dateStr) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('completions', 'readwrite');
    const store = tx.objectStore('completions');
    const index = store.index('habitDate');
    const req = index.get([habitId, dateStr]);

    req.onsuccess = () => {
      if (req.result) {
        store.delete(req.result.id);
        resolve(false); // uncompleted
      } else {
        const completion = {
          id: generateId(),
          habitId,
          date: dateStr,
          completedAt: new Date().toISOString()
        };
        store.put(completion);
        resolve(true); // completed
      }
    };
    req.onerror = () => reject(req.error);
  });
}

// ==================== Helpers ====================
function formatDate(date) {
  return date.toISOString().slice(0, 10);
}

function getToday() {
  return formatDate(new Date());
}

function getWeekDates(baseDate = new Date()) {
  const dates = [];
  const day = baseDate.getDay(); // 0 = Sunday
  const start = new Date(baseDate);
  start.setDate(baseDate.getDate() - day);

  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    dates.push(d);
  }
  return dates;
}

function calcStreak(completions) {
  if (!completions.length) return 0;
  const dates = [...new Set(completions.map(c => c.date))].sort().reverse();
  let streak = 0;
  let current = new Date();
  current.setHours(0, 0, 0, 0);

  // Allow today or yesterday as start
  const todayStr = formatDate(current);
  const yesterday = new Date(current);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = formatDate(yesterday);

  if (dates[0] !== todayStr && dates[0] !== yesterdayStr) return 0;

  let checkDate = dates[0] === todayStr ? current : yesterday;

  for (const d of dates) {
    const expected = formatDate(checkDate);
    if (d === expected) {
      streak++;
      checkDate.setDate(checkDate.getDate() - 1);
    } else if (d < expected) {
      break;
    }
  }
  return streak;
}

// ==================== State ====================
let habits = [];
let selectedDate = getToday();
let currentView = 'today';
let editingHabit = null;

const COLORS = [
  '#8b5cf6', '#ec4899', '#ef4444', '#f59e0b',
  '#22c55e', '#06b6d4', '#3b82f6', '#a855f7'
];

const ICONS = ['💧', '🧘', '⏰', '🛏️', '💊', '📖', '🏃', '💪', '🍎', '✍️', '🎯', '☕', '🌙', '🧠', '🎸', '🧹'];

// ==================== UI Rendering ====================
async function loadData() {
  habits = await getAllHabits();
  habits.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  render();
}

function render() {
  renderWeekStrip();
  if (currentView === 'today') renderToday();
  else if (currentView === 'stats') renderStats();
  else if (currentView === 'habits') renderHabitsList();
  updateNav();
}

async function renderToday() {
  const container = document.getElementById('habits-list');
  const completions = await getCompletionsForDate(selectedDate);
  const completedIds = new Set(completions.map(c => c.habitId));

  if (!habits.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="emoji">🌱</div>
        <h3>ابدأ رحلتك</h3>
        <p>أضف عادتك الأولى وابدأ ببناء عادات قوية</p>
      </div>
    `;
    return;
  }

  // Calculate total streak across all
  let totalStreak = 0;
  for (const h of habits) {
    const comps = await getCompletionsForHabit(h.id);
    totalStreak = Math.max(totalStreak, calcStreak(comps));
  }

  document.getElementById('total-streak').textContent = totalStreak;

  container.innerHTML = habits.map(habit => {
    const isDone = completedIds.has(habit.id);
    return `
      <div class="habit-card ${isDone ? 'completed' : ''}" data-id="${habit.id}">
        <div class="habit-icon" style="background: ${habit.color}22; color: ${habit.color}">
          ${habit.icon}
        </div>
        <div class="habit-info">
          <div class="habit-name">${habit.name}</div>
          <div class="habit-meta">
            <span class="habit-streak">🔥 ${habit._streak || 0}</span>
            ${habit.goal ? `<span>${habit.goal}</span>` : ''}
          </div>
        </div>
        <button class="check-btn ${isDone ? 'checked' : ''}" onclick="handleToggle('${habit.id}')">
          ${isDone ? '✓' : ''}
        </button>
      </div>
    `;
  }).join('');

  // Load streaks
  for (const habit of habits) {
    const comps = await getCompletionsForHabit(habit.id);
    habit._streak = calcStreak(comps);
  }
  // Re-render names with streaks
  container.querySelectorAll('.habit-card').forEach(card => {
    const id = card.dataset.id;
    const h = habits.find(x => x.id === id);
    if (h) {
      const streakEl = card.querySelector('.habit-streak');
      if (streakEl) streakEl.innerHTML = `🔥 ${h._streak || 0}`;
    }
  });
}

function renderWeekStrip() {
  const strip = document.getElementById('week-strip');
  if (!strip) return;
  const dates = getWeekDates(new Date(selectedDate + 'T12:00:00'));
  const today = getToday();
  const daysAr = ['أحد', 'إثن', 'ثلا', 'أرب', 'خمي', 'جمع', 'سبت'];

  strip.innerHTML = dates.map(d => {
    const str = formatDate(d);
    const isActive = str === selectedDate;
    const isToday = str === today;
    return `
      <button class="day-pill ${isActive ? 'active' : ''} ${isToday ? 'today' : ''}" onclick="selectDate('${str}')">
        ${daysAr[d.getDay()]}
        <span class="num">${d.getDate()}</span>
      </button>
    `;
  }).join('');
}

async function renderStats() {
  const container = document.getElementById('stats-content');
  if (!habits.length) {
    container.innerHTML = `<div class="empty-state"><div class="emoji">📊</div><h3>لا توجد بيانات بعد</h3></div>`;
    return;
  }

  let totalCompletions = 0;
  let bestStreak = 0;
  const habitStats = [];

  for (const h of habits) {
    const comps = await getCompletionsForHabit(h.id);
    totalCompletions += comps.length;
    const streak = calcStreak(comps);
    bestStreak = Math.max(bestStreak, streak);
    habitStats.push({ habit: h, count: comps.length, streak });
  }

  const last28 = [];
  for (let i = 27; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    last28.push(formatDate(d));
  }

  let completedDays = 0;
  for (const d of last28) {
    const comps = await getCompletionsForDate(d);
    if (comps.length > 0) completedDays++;
  }

  container.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card">
        <div class="label">أفضل سلسلة</div>
        <div class="value">🔥 ${bestStreak}</div>
        <div class="sub">يوم متواصل</div>
      </div>
      <div class="stat-card">
        <div class="label">إجمالي الإنجازات</div>
        <div class="value">${totalCompletions}</div>
        <div class="sub">مرة</div>
      </div>
      <div class="stat-card">
        <div class="label">آخر 28 يوم</div>
        <div class="value">${Math.round((completedDays / 28) * 100)}%</div>
        <div class="sub">${completedDays} يوم نشط</div>
      </div>
      <div class="stat-card">
        <div class="label">عدد العادات</div>
        <div class="value">${habits.length}</div>
        <div class="sub">عادة نشطة</div>
      </div>
    </div>

    <h3 style="margin: 24px 0 12px; font-size: 16px;">أداء العادات</h3>
    <div class="habits-list">
      ${habitStats.map(s => `
        <div class="habit-card">
          <div class="habit-icon" style="background: ${s.habit.color}22; color: ${s.habit.color}">
            ${s.habit.icon}
          </div>
          <div class="habit-info">
            <div class="habit-name">${s.habit.name}</div>
            <div class="habit-meta">
              <span class="habit-streak">🔥 ${s.streak}</span>
              <span>${s.count} إنجاز</span>
            </div>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

function renderHabitsList() {
  const container = document.getElementById('manage-habits');
  if (!habits.length) {
    container.innerHTML = `<div class="empty-state"><div class="emoji">✏️</div><h3>لا توجد عادات</h3><p>اضغط + لإضافة عادة جديدة</p></div>`;
    return;
  }

  container.innerHTML = `
    <div class="habits-list">
      ${habits.map(h => `
        <div class="habit-card" onclick="openEditHabit('${h.id}')">
          <div class="habit-icon" style="background: ${h.color}22; color: ${h.color}">
            ${h.icon}
          </div>
          <div class="habit-info">
            <div class="habit-name">${h.name}</div>
            <div class="habit-meta">${h.frequency || 'كل يوم'}</div>
          </div>
          <span style="color: var(--text-muted); font-size: 18px;">›</span>
        </div>
      `).join('')}
    </div>
  `;
}

function updateNav() {
  document.querySelectorAll('.nav-item').forEach(item => {
    item.classList.toggle('active', item.dataset.view === currentView);
  });
  document.querySelectorAll('.view').forEach(v => {
    v.classList.toggle('active', v.id === `view-${currentView}`);
  });

  const titles = { today: 'اليوم', stats: 'الإحصائيات', habits: 'العادات' };
  document.getElementById('page-title').textContent = titles[currentView] || 'Grit';
}

// ==================== Actions ====================
function selectDate(dateStr) {
  selectedDate = dateStr;
  render();
}

async function handleToggle(habitId) {
  const completed = await toggleCompletion(habitId, selectedDate);
  showToast(completed ? 'أحسنت! 🎉' : 'تم الإلغاء');
  render();
}

function switchView(view) {
  currentView = view;
  render();
}

function openAddHabit() {
  editingHabit = null;
  document.getElementById('modal-title').textContent = 'عادة جديدة';
  document.getElementById('habit-name').value = '';
  document.getElementById('habit-goal').value = '';
  selectedColor = COLORS[0];
  selectedIcon = ICONS[0];
  renderColorPicker();
  renderIconPicker();
  document.getElementById('delete-btn').style.display = 'none';
  openModal();
}

function openEditHabit(id) {
  const habit = habits.find(h => h.id === id);
  if (!habit) return;
  editingHabit = habit;
  document.getElementById('modal-title').textContent = 'تعديل العادة';
  document.getElementById('habit-name').value = habit.name;
  document.getElementById('habit-goal').value = habit.goal || '';
  selectedColor = habit.color;
  selectedIcon = habit.icon;
  renderColorPicker();
  renderIconPicker();
  document.getElementById('delete-btn').style.display = 'block';
  openModal();
}

let selectedColor = COLORS[0];
let selectedIcon = ICONS[0];

function renderColorPicker() {
  const el = document.getElementById('color-picker');
  el.innerHTML = COLORS.map(c => `
    <div class="color-option ${c === selectedColor ? 'selected' : ''}"
         style="background: ${c}"
         onclick="selectedColor='${c}'; renderColorPicker()"></div>
  `).join('');
}

function renderIconPicker() {
  const el = document.getElementById('icon-picker');
  el.innerHTML = ICONS.map(i => `
    <div class="icon-option ${i === selectedIcon ? 'selected' : ''}"
         onclick="selectedIcon='${i}'; renderIconPicker()">${i}</div>
  `).join('');
}

async function saveHabitForm() {
  const name = document.getElementById('habit-name').value.trim();
  if (!name) {
    showToast('أدخل اسم العادة');
    return;
  }

  const goal = document.getElementById('habit-goal').value.trim();

  if (editingHabit) {
    editingHabit.name = name;
    editingHabit.color = selectedColor;
    editingHabit.icon = selectedIcon;
    editingHabit.goal = goal;
    await saveHabit(editingHabit);
    showToast('تم التحديث');
  } else {
    const habit = {
      id: generateId(),
      name,
      color: selectedColor,
      icon: selectedIcon,
      goal,
      frequency: 'كل يوم',
      createdAt: Date.now(),
      order: habits.length
    };
    await saveHabit(habit);
    showToast('تمت إضافة العادة 🎉');
  }

  closeModal();
  await loadData();
}

async function deleteCurrentHabit() {
  if (!editingHabit) return;
  if (!confirm('هل أنت متأكد من حذف هذه العادة؟')) return;
  await deleteHabit(editingHabit.id);
  showToast('تم الحذف');
  closeModal();
  await loadData();
}

function openModal() {
  document.getElementById('habit-modal').classList.add('open');
}

function closeModal() {
  document.getElementById('habit-modal').classList.remove('open');
}

function showToast(msg) {
  const toast = document.getElementById('toast');
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2200);
}

// ==================== Init ====================
async function init() {
  await openDB();
  await loadData();

  // Register Service Worker
  if ('serviceWorker' in navigator) {
    try {
      await navigator.serviceWorker.register('./sw.js');
      console.log('SW registered');
    } catch (e) {
      console.log('SW registration failed', e);
    }
  }

  // Seed example habits if empty
  if (habits.length === 0) {
    const examples = [
      { name: 'اشرب الماء', icon: '💧', color: '#3b82f6', goal: '2 لتر' },
      { name: 'تأمل', icon: '🧘', color: '#8b5cf6', goal: '10 دقائق' },
      { name: 'استيقظ مبكراً', icon: '⏰', color: '#f59e0b', goal: '' },
      { name: 'رتب السرير', icon: '🛏️', color: '#ec4899', goal: '' },
    ];
    for (const ex of examples) {
      await saveHabit({
        id: generateId(),
        ...ex,
        frequency: 'كل يوم',
        createdAt: Date.now(),
        order: habits.length
      });
    }
    await loadData();
  }
}

document.addEventListener('DOMContentLoaded', init);
