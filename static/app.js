(() => {
  "use strict";

  const DAY_NAMES = ["ПН", "ВТ", "СР", "ЧТ", "ПТ", "СБ", "ВС"];
  const MONTHS_GEN = [
    "января", "февраля", "марта", "апреля", "мая", "июня",
    "июля", "августа", "сентября", "октября", "ноября", "декабря",
  ];
  const MONTHS_SHORT = [
    "янв", "фев", "мар", "апр", "мая", "июн",
    "июл", "авг", "сен", "окт", "ноя", "дек",
  ];
  const TYPE_ORDER = ["ALL", "ПРОБНЫЕ+", "ПРОБНЫЕ", "ИНДИВ.", "РЕШИТЬ"];
  const TYPE_CLASS = {
    "ПРОБНЫЕ+": "type-plus",
    "ПРОБНЫЕ": "type-prob",
    "ИНДИВ.": "type-ind",
    "РЕШИТЬ": "type-resh",
  };
  const REASON_LABELS = {
    student_request: "Запрос ученика",
    teacher_request: "Запрос преподавателя",
    school_initiative: "Инициатива школы",
    technical_issue: "Технический сбой",
  };
  const STATUS_LABELS = {
    scheduled: "Запланирован",
    rescheduled: "Перенесён",
    cancelled: "Отменён",
  };
  const LIMIT = 2;
  const MIN_ADVANCE_HOURS = 2;

  const state = {
    lessons: [],
    users: new Map(),
    weekStart: startOfWeek(new Date()),
    typeFilter: "ALL",
    showRescheduled: false,
    search: "",
    loading: true,
    loadError: null,
    selectedLessonId: null,
    detail: null,
    detailLoading: false,
    detailError: null,
    modalLessonId: null,
    modalSubmitting: false,
    conflictLessonId: null,
    newLessonId: null,
    legendCollapsed: false,
  };

  const els = {
    tzLabel: document.getElementById("tz-label"),
    weekLabel: document.getElementById("week-label"),
    prevWeek: document.getElementById("prev-week"),
    nextWeek: document.getElementById("next-week"),
    todayBtn: document.getElementById("today-btn"),
    refreshBtn: document.getElementById("refresh-btn"),
    legendPanel: document.getElementById("legend-panel"),
    collapseLegend: document.getElementById("collapse-legend"),
    typeFilters: document.getElementById("type-filters"),
    searchInput: document.getElementById("search-input"),
    showRescheduled: document.getElementById("show-rescheduled"),
    matrix: document.getElementById("matrix"),
    matrixScroll: document.getElementById("matrix-scroll"),
    matrixEmpty: document.getElementById("matrix-empty"),
    matrixLoading: document.getElementById("matrix-loading"),
    emptyResetBtn: document.getElementById("empty-reset-btn"),
    overlay: document.getElementById("drawer-overlay"),
    drawer: document.getElementById("drawer"),
    drawerContent: document.getElementById("drawer-content"),
    modalBackdrop: document.getElementById("modal-backdrop"),
    modalClose: document.getElementById("modal-close"),
    modalCancel: document.getElementById("modal-cancel"),
    modalSubmit: document.getElementById("modal-submit"),
    modalSummary: document.getElementById("modal-lesson-summary"),
    form: document.getElementById("reschedule-form"),
    newStartTime: document.getElementById("new-start-time"),
    reason: document.getElementById("reason"),
    idempotencyKey: document.getElementById("idempotency-key"),
    regenKey: document.getElementById("regen-key"),
    quickTimes: document.getElementById("quick-times"),
    formError: document.getElementById("form-error"),
    toastStack: document.getElementById("toast-stack"),
  };

  // ------------------------------------------------------------- Utilities

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[char]));
  }

  function pad2(value) {
    return String(value).padStart(2, "0");
  }

  function typeClass(type) {
    return TYPE_CLASS[type] || (type === "ALL" ? "type-all" : "type-other");
  }

  function localDate(iso) {
    return new Date(iso);
  }

  function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function addDays(date, days) {
    const copy = new Date(date);
    copy.setDate(copy.getDate() + days);
    return copy;
  }

  function startOfWeek(date) {
    const base = startOfDay(date);
    const weekday = (base.getDay() + 6) % 7; // Monday = 0
    base.setDate(base.getDate() - weekday);
    return base;
  }

  function sameDay(first, second) {
    return first.getFullYear() === second.getFullYear()
      && first.getMonth() === second.getMonth()
      && first.getDate() === second.getDate();
  }

  function formatHour(hour) {
    return `${pad2(hour)}:00`;
  }

  function formatTime(date) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }

  function formatDateLong(date) {
    return `${date.getDate()} ${MONTHS_GEN[date.getMonth()]} ${date.getFullYear()}`;
  }

  function formatDateShort(date) {
    return `${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}`;
  }

  function formatDateTime(date) {
    return `${formatDateShort(date)}, ${formatTime(date)}`;
  }

  function formatDuration(start, end) {
    const minutes = Math.round((end.getTime() - start.getTime()) / 60000);
    return `${minutes} ${pluralize(minutes, ["минута", "минуты", "минут"])}`;
  }

  function formatWeekRange(start) {
    const end = addDays(start, 6);
    if (start.getFullYear() === end.getFullYear() && start.getMonth() === end.getMonth()) {
      return `${start.getDate()} – ${end.getDate()} ${MONTHS_GEN[end.getMonth()]} ${end.getFullYear()}`;
    }
    if (start.getFullYear() === end.getFullYear()) {
      return `${start.getDate()} ${MONTHS_GEN[start.getMonth()]} – ${end.getDate()} ${MONTHS_GEN[end.getMonth()]} ${end.getFullYear()}`;
    }
    return `${start.getDate()} ${MONTHS_SHORT[start.getMonth()]} ${start.getFullYear()} – ${end.getDate()} ${MONTHS_SHORT[end.getMonth()]} ${end.getFullYear()}`;
  }

  function pluralize(value, forms) {
    const lastTwo = value % 100;
    const lastOne = value % 10;
    if (lastOne === 1 && lastTwo !== 11) return forms[0];
    if (lastOne >= 2 && lastOne <= 4 && (lastTwo < 12 || lastTwo > 14)) return forms[1];
    return forms[2];
  }

  function prettyReason(reason) {
    return reason ? (REASON_LABELS[reason] || reason) : "";
  }

  function toDatetimeLocalValue(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }

  function tzOffsetLabel() {
    const offset = -new Date().getTimezoneOffset();
    const sign = offset >= 0 ? "+" : "-";
    const abs = Math.abs(offset);
    const hours = Math.floor(abs / 60);
    const minutes = abs % 60;
    return `UTC${sign}${hours}${minutes ? `:${pad2(minutes)}` : ""}`;
  }

  function generateIdempotencyKey() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  async function apiFetch(path, options = {}) {
    const { headers: extraHeaders, ...rest } = options;
    const headers = {
      ...(rest.body ? { "Content-Type": "application/json" } : {}),
      ...(extraHeaders || {}),
    };
    const response = await fetch(path, { ...rest, headers });
    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (error) {
        data = text;
      }
    }
    return { ok: response.ok, status: response.status, data };
  }

  function extractErrorDetail(data) {
    if (!data) return "Неизвестная ошибка";
    if (typeof data === "string") return data;
    if (typeof data.detail === "string") return data.detail;
    if (Array.isArray(data.detail)) {
      return data.detail.map((item) => {
        const location = Array.isArray(item.loc)
          ? item.loc.filter((part) => part !== "body").join(".")
          : "";
        return location ? `${location}: ${item.msg}` : item.msg;
      }).join("; ");
    }
    return JSON.stringify(data);
  }

  function showToast(message, kind = "info") {
    const toast = document.createElement("div");
    toast.className = `toast toast--${kind}`;
    const icon = document.createElement("span");
    icon.className = "toast-icon";
    icon.textContent = kind === "success" ? "✓" : kind === "error" ? "!" : "i";
    const text = document.createElement("span");
    text.textContent = message;
    toast.append(icon, text);
    els.toastStack.appendChild(toast);
    window.setTimeout(() => {
      toast.classList.add("leaving");
      window.setTimeout(() => toast.remove(), 230);
    }, 4300);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (error) {
      // fallback ниже
    }
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch (error) {
      return false;
    }
  }

  // ---------------------------------------------------------------- Data

  function lessonsInWeek(lessons = state.lessons) {
    const start = state.weekStart;
    const end = addDays(start, 7);
    return lessons.filter((lesson) => {
      const date = localDate(lesson.start_time);
      return date >= start && date < end;
    });
  }

  function userLabel(userId) {
    const user = state.users.get(userId);
    return user ? user.full_name : `ID ${String(userId).slice(0, 8)}…`;
  }

  function matchesSearch(lesson, query) {
    const teacher = state.users.get(lesson.teacher_id);
    const student = state.users.get(lesson.student_id);
    const haystack = [
      lesson.subject,
      lesson.level,
      lesson.lesson_type,
      lesson.lesson_type === "ИНДИВ." ? "индивидуальное" : "",
      teacher ? teacher.full_name : "",
      student ? student.full_name : "",
      lesson.id,
      STATUS_LABELS[lesson.status] || lesson.status,
      prettyReason(lesson.reschedule_reason),
    ].filter(Boolean).join(" ").toLowerCase();
    return haystack.includes(query);
  }

  function getFilteredWeekLessons() {
    const start = state.weekStart;
    const end = addDays(start, 7);
    const query = state.search.trim().toLowerCase();
    return state.lessons
      .filter((lesson) => {
        const date = localDate(lesson.start_time);
        if (date < start || date >= end) return false;
        if (lesson.status === "cancelled") return false;
        if (lesson.status === "rescheduled" && !state.showRescheduled) return false;
        if (state.typeFilter !== "ALL" && lesson.lesson_type !== state.typeFilter) return false;
        if (query && !matchesSearch(lesson, query)) return false;
        return true;
      })
      .sort((a, b) => localDate(a.start_time) - localDate(b.start_time));
  }

  function getMatrixRange() {
    const weekLessons = lessonsInWeek().filter((lesson) => lesson.status !== "cancelled");
    if (!weekLessons.length) return { minHour: 8, maxHour: 20 };
    const hours = weekLessons.map((lesson) => localDate(lesson.start_time).getHours());
    let minHour = Math.max(0, Math.min(...hours) - 1);
    let maxHour = Math.min(24, Math.max(...hours) + 2);
    if (maxHour - minHour < 7) maxHour = Math.min(24, minHour + 7);
    if (maxHour <= minHour) return { minHour: 8, maxHour: 20 };
    return { minHour, maxHour };
  }

  function demandFor(dayIndex, hour) {
    const weekend = dayIndex >= 5;
    let base = 1;
    if (hour >= 15 && hour <= 19) base = 3;
    else if (hour >= 10 && hour <= 14) base = 2;
    if (weekend && hour >= 10) base += 1;
    const jitter = ((dayIndex * 7 + hour * 11) % 5) - 2;
    const score = base + jitter;
    if (score >= 3) return "high";
    if (score >= 2) return "medium";
    return "low";
  }

  // -------------------------------------------------------------- Rendering

  function updateWeekLabel() {
    els.weekLabel.textContent = formatWeekRange(state.weekStart);
  }

  function renderTypeFilters() {
    const types = [...TYPE_ORDER];
    for (const lesson of state.lessons) {
      if (lesson.lesson_type && !types.includes(lesson.lesson_type)) {
        types.push(lesson.lesson_type);
      }
    }
    const baseLessons = lessonsInWeek().filter((lesson) => (
      lesson.status === "scheduled"
      || (lesson.status === "rescheduled" && state.showRescheduled)
    ));
    els.typeFilters.innerHTML = types.map((type) => {
      const active = state.typeFilter === type;
      const count = type === "ALL"
        ? baseLessons.length
        : baseLessons.filter((lesson) => lesson.lesson_type === type).length;
      const label = type === "ALL" ? "ЛЮБОЕ ЗАНЯТИЕ" : escapeHtml(type);
      return `
        <button type="button"
          class="type-chip ${typeClass(type)}${active ? " active" : ""}${count === 0 ? " is-empty" : ""}"
          data-type-filter="${escapeHtml(type)}"
          aria-pressed="${active}">
          ${label}<span class="chip-count">${count}</span>
        </button>`;
    }).join("");
  }

  function cardSigns(lesson) {
    if (lesson.status === "rescheduled") {
      return `<span class="card-sign card-sign--gray" title="Урок перенесён">→</span>`;
    }
    if (lesson.reschedule_count >= LIMIT) {
      return `<span class="card-sign card-sign--red" title="Лимит переносов исчерпан">!</span>`;
    }
    const signs = [];
    if (lesson.reschedule_count > 0) {
      signs.push(`<span class="card-sign card-sign--amber" title="Урок переносили ${lesson.reschedule_count} раз">↻${lesson.reschedule_count}</span>`);
    }
    signs.push(`<span class="card-sign card-sign--green" title="Урок можно перенести">✓</span>`);
    return signs.join("");
  }

  function cardPill(lesson) {
    if (lesson.status === "rescheduled") return { className: "gray", text: "перенесён" };
    if (lesson.reschedule_count >= LIMIT) return { className: "red", text: "лимит 2/2" };
    if (lesson.reschedule_count > 0) {
      return { className: "amber", text: `перенос ${lesson.reschedule_count}/2` };
    }
    return { className: "green", text: "свободно" };
  }

  function renderCard(lesson) {
    const start = localDate(lesson.start_time);
    const end = localDate(lesson.end_time);
    const pill = cardPill(lesson);
    const classes = [
      "lesson-card",
      typeClass(lesson.lesson_type),
      lesson.status === "rescheduled" ? "status-rescheduled" : "",
      state.selectedLessonId === lesson.id ? "is-selected" : "",
      state.conflictLessonId === lesson.id ? "is-conflict" : "",
      state.newLessonId === lesson.id ? "is-new" : "",
    ].filter(Boolean).join(" ");
    return `
      <button type="button" class="${classes}" data-lesson-id="${lesson.id}"
        title="${escapeHtml(lesson.subject)}${lesson.level ? ` · ${escapeHtml(lesson.level)}` : ""}">
        <span class="card-head">
          <span class="card-type">${escapeHtml(lesson.lesson_type || "УРОК")}</span>
          <span class="card-signs">${cardSigns(lesson)}</span>
        </span>
        <span class="card-body">
          <span class="card-subject">${escapeHtml(lesson.subject)}</span>
          ${lesson.level ? `<span class="card-level">${escapeHtml(lesson.level)}</span>` : ""}
          <span class="card-footer">
            <span class="card-pill card-pill--${pill.className}">${escapeHtml(pill.text)}</span>
            <span class="card-time">${formatTime(start)}–${formatTime(end)}</span>
          </span>
        </span>
      </button>`;
  }

  function renderMatrix() {
    if (state.loadError) {
      els.matrix.innerHTML = `
        <div class="matrix-error">
          <div class="matrix-error-icon">!</div>
          <div class="matrix-error-title">Не удалось загрузить расписание</div>
          <div class="matrix-error-text">${escapeHtml(state.loadError)}</div>
          <button type="button" class="primary-btn" data-retry-load>Повторить запрос</button>
        </div>`;
      els.matrixEmpty.hidden = true;
      return;
    }

    const { minHour, maxHour } = getMatrixRange();
    const filteredLessons = getFilteredWeekLessons();
    const today = new Date();
    const buckets = new Map();

    for (const lesson of filteredLessons) {
      const date = localDate(lesson.start_time);
      const dayIndex = Math.round((startOfDay(date) - state.weekStart) / 86400000);
      if (dayIndex < 0 || dayIndex > 6) continue;
      const rawHour = date.getHours();
      const hour = Math.min(Math.max(rawHour, minHour), maxHour - 1);
      const key = `${dayIndex}-${hour}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(lesson);
    }

    let html = `
      <div class="matrix-corner">
        Время
        <small>${escapeHtml(tzOffsetLabel())}</small>
      </div>`;

    for (let dayIndex = 0; dayIndex < 7; dayIndex += 1) {
      const dayDate = addDays(state.weekStart, dayIndex);
      const isToday = sameDay(dayDate, today);
      const isWeekend = dayIndex >= 5;
      html += `
        <div class="day-head${isToday ? " is-today" : ""}${isWeekend ? " is-weekend" : ""}" role="columnheader">
          <span class="day-name">${DAY_NAMES[dayIndex]}</span>
          <span class="day-date${isToday ? " is-today" : ""}">${pad2(dayDate.getDate())}.${pad2(dayDate.getMonth() + 1)}</span>
        </div>`;
    }

    for (let hour = minHour; hour < maxHour; hour += 1) {
      html += `<div class="time-cell">${formatHour(hour)}–${formatHour(hour + 1)}</div>`;
      for (let dayIndex = 0; dayIndex < 7; dayIndex += 1) {
        const dayDate = addDays(state.weekStart, dayIndex);
        const isToday = sameDay(dayDate, today);
        const key = `${dayIndex}-${hour}`;
        const slotLessons = (buckets.get(key) || [])
          .slice()
          .sort((a, b) => localDate(a.start_time) - localDate(b.start_time));
        const hasConflict = slotLessons.some((lesson) => lesson.id === state.conflictLessonId);
        const classes = [
          "slot",
          `demand-${demandFor(dayIndex, hour)}`,
          dayIndex >= 5 ? "is-weekend" : "",
          isToday ? "slot--today" : "",
          hasConflict ? "slot--conflict" : "",
        ].filter(Boolean).join(" ");
        html += `
          <div class="${classes}" data-day="${dayIndex}" data-hour="${hour}" role="gridcell">
            ${slotLessons.map(renderCard).join("")}
          </div>`;
      }
    }

    els.matrix.innerHTML = html;
    els.matrixEmpty.hidden = filteredLessons.length > 0 || state.loading;
  }

  function renderAll() {
    updateWeekLabel();
    renderTypeFilters();
    renderMatrix();
  }

  // ---------------------------------------------------------------- Drawer

  function openDrawerUI() {
    els.drawer.classList.add("open");
    els.drawer.setAttribute("aria-hidden", "false");
    els.overlay.classList.add("show");
    els.overlay.setAttribute("aria-hidden", "false");
  }

  function closeDrawer() {
    els.drawer.classList.remove("open");
    els.drawer.setAttribute("aria-hidden", "true");
    els.overlay.classList.remove("show");
    els.overlay.setAttribute("aria-hidden", "true");
    state.selectedLessonId = null;
    state.detail = null;
    state.detailLoading = false;
    state.detailError = null;
    renderMatrix();
  }

  function buildChain(lesson, history) {
    const chain = [...history, lesson];
    const seen = new Set(chain.map((item) => item.id));
    let last = lesson;
    let guard = 0;
    while (guard < 20) {
      guard += 1;
      const child = state.lessons.find((item) => (
        item.previous_lesson_id === last.id && !seen.has(item.id)
      ));
      if (!child) break;
      seen.add(child.id);
      chain.push(child);
      last = child;
    }
    return chain;
  }

  function renderStatusPill(lesson) {
    if (lesson.status === "scheduled" && lesson.reschedule_count >= LIMIT) {
      return `<span class="status-pill status-pill--red">Запланирован · лимит 2/2</span>`;
    }
    if (lesson.status === "scheduled" && lesson.reschedule_count > 0) {
      return `<span class="status-pill status-pill--amber">Запланирован · перенос ${lesson.reschedule_count}/2</span>`;
    }
    if (lesson.status === "scheduled") {
      return `<span class="status-pill status-pill--green">Запланирован · можно перенести</span>`;
    }
    if (lesson.status === "rescheduled") {
      return `<span class="status-pill status-pill--gray">Перенесён${lesson.reschedule_reason ? ` · ${escapeHtml(prettyReason(lesson.reschedule_reason))}` : ""}</span>`;
    }
    return `<span class="status-pill status-pill--gray">Отменён</span>`;
  }

  function renderDrawerContent() {
    if (!state.selectedLessonId) {
      els.drawerContent.innerHTML = "";
      return;
    }

    const closeBtn = `<button type="button" class="icon-btn drawer-close" data-close-drawer aria-label="Закрыть">✕</button>`;

    if (state.detailLoading && !state.detail) {
      els.drawerContent.innerHTML = `
        <div class="drawer-top">
          <span class="skeleton" style="width:92px;height:24px"></span>
          ${closeBtn}
        </div>
        <div class="skeleton" style="width:72%;height:28px;margin-bottom:10px"></div>
        <div class="skeleton" style="width:45%;height:14px;margin-bottom:16px"></div>
        <div class="skeleton" style="width:100%;height:32px;border-radius:999px;margin-bottom:16px"></div>
        <div class="skeleton" style="width:100%;height:160px;margin-bottom:14px"></div>
        <div class="skeleton" style="width:100%;height:44px"></div>`;
      return;
    }

    if (state.detailError) {
      els.drawerContent.innerHTML = `
        <div class="drawer-top">${closeBtn}</div>
        <div class="notice notice--red">
          Не удалось загрузить детали урока: ${escapeHtml(state.detailError)}
        </div>
        <div class="drawer-actions">
          <button type="button" class="primary-btn full-width" data-retry-detail>Повторить</button>
        </div>`;
      return;
    }

    const lesson = state.detail;
    if (!lesson) {
      els.drawerContent.innerHTML = `<div class="drawer-top">${closeBtn}</div>`;
      return;
    }

    const start = localDate(lesson.start_time);
    const end = localDate(lesson.end_time);
    const teacher = state.users.get(lesson.teacher_id);
    const student = state.users.get(lesson.student_id);
    const history = Array.isArray(lesson.history) ? lesson.history : [];
    const chain = buildChain(lesson, history);
    const nextLesson = state.lessons.find((item) => item.previous_lesson_id === lesson.id);

    let actionsHtml = "";
    if (lesson.status === "scheduled" && lesson.reschedule_count < LIMIT) {
      const left = LIMIT - lesson.reschedule_count;
      actionsHtml = `
        <div class="drawer-actions">
          <button type="button" class="primary-btn full-width" data-open-reschedule>Перенести урок</button>
          <div class="drawer-hint">
            Доступно ещё ${left} ${pluralize(left, ["перенос", "переноса", "переносов"])} из ${LIMIT} · новое время минимум через 2 часа
          </div>
        </div>`;
    } else if (lesson.status === "scheduled") {
      actionsHtml = `
        <div class="drawer-actions">
          <div class="notice notice--red">
            Лимит переносов исчерпан: этот урок уже переносили 2 раза. Создайте новый урок или свяжитесь с методистом.
          </div>
        </div>`;
    } else if (lesson.status === "rescheduled") {
      actionsHtml = `
        <div class="drawer-actions">
          <div class="notice">
            Урок уже перенесён${lesson.reschedule_reason ? `, причина — ${escapeHtml(prettyReason(lesson.reschedule_reason).toLowerCase())}` : ""}. Вся цепочка переносов показана ниже.
          </div>
          ${nextLesson ? `<button type="button" class="primary-btn full-width" data-open-lesson="${nextLesson.id}">Открыть новый урок</button>` : ""}
        </div>`;
    }

    const detailsRows = [
      ["Дата и время", `${formatDateLong(start)}, ${formatTime(start)}–${formatTime(end)}`],
      ["Преподаватель", teacher ? teacher.full_name : userLabel(lesson.teacher_id)],
      ["Ученик", student ? student.full_name : userLabel(lesson.student_id)],
      ["Тип занятия", lesson.lesson_type || "—"],
      ["Уровень", lesson.level || "—"],
      ["Длительность", formatDuration(start, end)],
      ["Переносы", `${lesson.reschedule_count} / ${LIMIT}`],
      ["Причина переноса", lesson.reschedule_reason ? prettyReason(lesson.reschedule_reason) : "—"],
      ["Обновлён", formatDateTime(localDate(lesson.updated_at))],
    ];

    const chainHtml = chain.map((item) => {
      const itemStart = localDate(item.start_time);
      const itemEnd = localDate(item.end_time);
      const isSelected = item.id === lesson.id;
      const isRescheduled = item.status === "rescheduled";
      const itemClass = isSelected
        ? "is-current"
        : (isRescheduled ? "is-old" : "is-next");
      const meta = isRescheduled
        ? `Перенесён${item.reschedule_reason ? ` · ${escapeHtml(prettyReason(item.reschedule_reason))}` : ""}`
        : (item.reschedule_count >= LIMIT
          ? "Запланирован · лимит 2/2"
          : `Запланирован · переносов ${item.reschedule_count}/2`);
      return `
        <div class="chain-item ${itemClass}">
          <div class="chain-rail"><span class="chain-dot"></span></div>
          <div class="chain-body">
            <div class="chain-date">${formatDateShort(itemStart)}, ${formatTime(itemStart)}–${formatTime(itemEnd)}${isSelected ? " · выбранный урок" : ""}</div>
            <div class="chain-meta">${escapeHtml(item.lesson_type || "УРОК")} · ${escapeHtml(item.subject)} · ${meta}</div>
            ${isSelected ? "" : `<div class="chain-actions"><button type="button" class="link-btn" data-open-lesson="${item.id}">Открыть урок</button></div>`}
          </div>
        </div>`;
    }).join("");

    els.drawerContent.innerHTML = `
      <div class="drawer-top">
        <span class="drawer-type-chip ${typeClass(lesson.lesson_type)}">${escapeHtml(lesson.lesson_type || "УРОК")}</span>
        ${closeBtn}
      </div>

      <h2 class="drawer-subject">${escapeHtml(lesson.subject)}</h2>
      <p class="drawer-sub">${escapeHtml(lesson.level || "Уровень не указан")} · ${escapeHtml(formatDateLong(start))}</p>

      ${renderStatusPill(lesson)}
      ${actionsHtml}

      <div class="drawer-section">
        <h3 class="drawer-section-title">Детали урока</h3>
        <div class="detail-list">
          ${detailsRows.map(([label, value]) => `
            <div class="detail-row">
              <span class="detail-label">${escapeHtml(label)}</span>
              <span class="detail-value">${escapeHtml(value)}</span>
            </div>`).join("")}
        </div>
      </div>

      <div class="drawer-section">
        <h3 class="drawer-section-title">История переносов</h3>
        <div class="chain">${chainHtml}</div>
      </div>

      <div class="drawer-section">
        <h3 class="drawer-section-title">Идентификатор урока</h3>
        <div class="id-row">
          <code>${escapeHtml(lesson.id)}</code>
          <button type="button" class="copy-btn" data-copy-id="${escapeHtml(lesson.id)}">Копировать</button>
        </div>
      </div>`;
  }

  function renderDrawer() {
    renderDrawerContent();
  }

  async function openLesson(lessonId) {
    state.selectedLessonId = lessonId;
    state.detail = null;
    state.detailError = null;
    state.detailLoading = true;
    openDrawerUI();
    renderDrawer();
    renderMatrix();

    try {
      const { ok, data } = await apiFetch(`/lessons/${lessonId}`);
      if (state.selectedLessonId !== lessonId) return;
      if (!ok) throw new Error(extractErrorDetail(data));
      state.detail = data;
      state.detailLoading = false;
      state.detailError = null;
      renderDrawer();
      renderMatrix();
    } catch (error) {
      if (state.selectedLessonId !== lessonId) return;
      state.detailLoading = false;
      state.detailError = error.message || "Ошибка сети";
      renderDrawer();
    }
  }

  // ----------------------------------------------------------------- Modal

  function hideFormError() {
    els.formError.hidden = true;
    els.formError.innerHTML = "";
    els.formError.classList.remove("is-info");
  }

  function friendlyErrorMessage(status, detail) {
    if (detail.startsWith("Teacher has a conflict")) {
      return "У преподавателя уже есть урок в это время — выберите другое время.";
    }
    if (detail.startsWith("Student has a conflict")) {
      return "У ученика уже есть урок в это время — выберите другое время.";
    }
    if (detail === "Reschedule limit exceeded (max 2)") {
      return "Лимит переносов исчерпан: этот урок уже переносили 2 раза.";
    }
    if (detail.startsWith("New start time must be at least 2 hours")) {
      return "Новое время должно быть минимум на 2 часа позже текущего момента.";
    }
    if (detail.startsWith("Lesson cannot be rescheduled")) {
      return "Урок уже нельзя перенести: он уже перенесён или отменён.";
    }
    if (status === 404) {
      return "Урок не найден — возможно, расписание обновилось.";
    }
    if (status === 422) {
      return "Проверьте параметры запроса.";
    }
    return "Не удалось перенести урок.";
  }

  function showFormError(friendly, meta = null) {
    const parts = [`<div class="error-friendly">${escapeHtml(friendly)}</div>`];
    if (meta && meta.detail) {
      parts.push(`<div class="error-tech">HTTP ${meta.status} · ${escapeHtml(meta.detail)}</div>`);
    }
    if (meta && meta.showConflict && state.conflictLessonId) {
      parts.push('<div class="error-actions"><button type="button" class="link-btn" data-show-conflict>Показать конфликтный урок в сетке</button></div>');
    }
    els.formError.innerHTML = parts.join("");
    els.formError.classList.remove("is-info");
    els.formError.hidden = false;
  }

  function defaultNewStart(lesson) {
    const now = new Date();
    const earliest = new Date(now.getTime() + (MIN_ADVANCE_HOURS + 1) * 3600000);
    const original = localDate(lesson.start_time);
    const nextDay = new Date(original.getTime());
    nextDay.setDate(nextDay.getDate() + 1);
    const candidate = nextDay.getTime() > earliest.getTime() ? new Date(nextDay.getTime()) : new Date(earliest.getTime());
    candidate.setSeconds(0, 0);
    const remainder = candidate.getMinutes() % 5;
    if (remainder !== 0) candidate.setMinutes(candidate.getMinutes() + (5 - remainder));
    return candidate;
  }

  function renderModalSummary(lesson) {
    const teacher = state.users.get(lesson.teacher_id);
    const student = state.users.get(lesson.student_id);
    const start = localDate(lesson.start_time);
    const end = localDate(lesson.end_time);
    els.modalSummary.innerHTML = `
      <div class="summary-card ${typeClass(lesson.lesson_type)}">
        <span class="summary-chip">${escapeHtml(lesson.lesson_type || "УРОК")}</span>
        <div class="summary-body">
          <div class="summary-subject">${escapeHtml(lesson.subject)}${lesson.level ? ` · ${escapeHtml(lesson.level)}` : ""}</div>
          <div class="summary-meta">
            Сейчас: ${escapeHtml(formatDateLong(start))}, ${formatTime(start)}–${formatTime(end)}
            · ${escapeHtml(teacher ? teacher.full_name : userLabel(lesson.teacher_id))}
            → ${escapeHtml(student ? student.full_name : userLabel(lesson.student_id))}
          </div>
        </div>
      </div>`;
  }

  function openRescheduleModal(lesson) {
    if (!lesson) return;
    if (lesson.status !== "scheduled") {
      showToast("Перенести можно только запланированный урок", "error");
      return;
    }
    if (lesson.reschedule_count >= LIMIT) {
      showToast("Лимит переносов исчерпан (максимум 2)", "error");
      return;
    }
    state.modalLessonId = lesson.id;
    state.modalSubmitting = false;
    state.conflictLessonId = null;
    hideFormError();
    renderModalSummary(lesson);
    els.reason.value = "student_request";
    els.idempotencyKey.value = generateIdempotencyKey();
    els.newStartTime.value = toDatetimeLocalValue(defaultNewStart(lesson));
    restoreModalButtons();
    els.modalBackdrop.classList.add("open");
    els.modalBackdrop.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
    renderMatrix();
    window.setTimeout(() => els.newStartTime.focus(), 60);
  }

  function restoreModalButtons() {
    els.modalSubmit.disabled = false;
    els.modalSubmit.classList.remove("is-loading");
    els.modalSubmit.textContent = "Перенести урок";
    els.modalCancel.disabled = false;
    els.modalClose.disabled = false;
  }

  function closeModal() {
    if (state.modalSubmitting) return;
    els.modalBackdrop.classList.remove("open");
    els.modalBackdrop.setAttribute("aria-hidden", "true");
    document.body.classList.remove("modal-open");
    state.modalLessonId = null;
    hideFormError();
    restoreModalButtons();
  }

  function handleRescheduleError(status, detail) {
    const friendly = friendlyErrorMessage(status, detail);
    const previousConflict = state.conflictLessonId;
    state.conflictLessonId = null;

    if (status === 409) {
      const match = detail.match(/with lesson\s+([0-9a-fA-F-]{36})/i);
      if (match) {
        const conflictId = match[1];
        const conflictLesson = state.lessons.find((lesson) => lesson.id === conflictId);
        if (conflictLesson) {
          state.conflictLessonId = conflictId;
          state.typeFilter = "ALL";
          state.search = "";
          els.searchInput.value = "";
          state.weekStart = startOfWeek(localDate(conflictLesson.start_time));
          renderAll();
        }
      }
    }

    if (!state.conflictLessonId && previousConflict) {
      renderMatrix();
    }

    showFormError(friendly, {
      status,
      detail,
      showConflict: Boolean(state.conflictLessonId),
    });

    if (state.conflictLessonId) {
      window.requestAnimationFrame(() => {
        const card = document.querySelector(`.lesson-card[data-lesson-id="${state.conflictLessonId}"]`);
        if (card) card.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
      });
    }
  }

  function setQuickTime(kind) {
    if (!state.modalLessonId) return;
    const lesson = state.lessons.find((item) => item.id === state.modalLessonId)
      || state.detail;
    if (!lesson) return;
    const now = new Date();
    const minAllowed = now.getTime() + MIN_ADVANCE_HOURS * 3600000 + 60000;
    const original = localDate(lesson.start_time);
    let candidate;

    if (kind === "3h") {
      candidate = new Date(now.getTime() + 3 * 3600000);
    } else if (kind === "tomorrow") {
      candidate = new Date(original.getTime());
      candidate.setDate(candidate.getDate() + 1);
      let guard = 0;
      while (candidate.getTime() <= minAllowed && guard < 40) {
        candidate.setDate(candidate.getDate() + 1);
        guard += 1;
      }
    } else {
      candidate = new Date(original.getTime());
      candidate.setDate(candidate.getDate() + 7);
      if (candidate.getTime() <= minAllowed) {
        candidate = new Date(now.getTime() + 7 * 24 * 3600000);
      }
    }

    candidate.setSeconds(0, 0);
    const remainder = candidate.getMinutes() % 5;
    if (remainder !== 0) candidate.setMinutes(candidate.getMinutes() + (5 - remainder));
    els.newStartTime.value = toDatetimeLocalValue(candidate);
    els.newStartTime.focus();
  }

  async function submitReschedule(event) {
    event.preventDefault();
    if (state.modalSubmitting) return;

    const lessonId = state.modalLessonId;
    if (!lessonId) return;

    const rawValue = els.newStartTime.value;
    if (!rawValue) {
      showFormError("Укажите новое время начала урока.");
      return;
    }
    const chosenDate = new Date(rawValue);
    if (Number.isNaN(chosenDate.getTime())) {
      showFormError("Некорректная дата или время.");
      return;
    }

    const reason = els.reason.value;
    const idempotencyKey = els.idempotencyKey.value.trim() || generateIdempotencyKey();
    els.idempotencyKey.value = idempotencyKey;

    state.modalSubmitting = true;
    els.modalSubmit.disabled = true;
    els.modalSubmit.classList.add("is-loading");
    els.modalSubmit.textContent = "Переносим…";
    els.modalCancel.disabled = true;
    els.modalClose.disabled = true;
    hideFormError();

    try {
      const { ok, status, data } = await apiFetch(`/lessons/${lessonId}/reschedule`, {
        method: "POST",
        body: JSON.stringify({
          new_start_time: chosenDate.toISOString(),
          reason,
          idempotency_key: idempotencyKey,
        }),
      });

      if (!ok) {
        handleRescheduleError(status, extractErrorDetail(data));
        return;
      }

      const response = data;
      state.modalSubmitting = false;
      restoreModalButtons();
      state.conflictLessonId = null;
      state.newLessonId = response.new_lesson.id;
      state.weekStart = startOfWeek(localDate(response.new_lesson.start_time));
      closeModal();

      await loadData({ silent: true });
      const newStart = localDate(response.new_lesson.start_time);
      const newEnd = localDate(response.new_lesson.end_time);
      showToast(
        `Урок перенесён: ${formatDateLong(newStart)}, ${formatTime(newStart)}–${formatTime(newEnd)}`,
        "success",
      );
      openLesson(response.new_lesson.id);

      window.setTimeout(() => {
        if (state.newLessonId === response.new_lesson.id) {
          state.newLessonId = null;
          renderMatrix();
        }
      }, 2800);
    } catch (error) {
      showFormError(
        "Нет связи с сервером. Повторите отправку — ключ идемпотентности защитит от создания дубля.",
      );
    } finally {
      state.modalSubmitting = false;
      restoreModalButtons();
    }
  }

  // ---------------------------------------------------------------- Loading

  async function loadData({ silent = false } = {}) {
    if (!silent) {
      state.loading = true;
      state.loadError = null;
      els.matrixLoading.hidden = false;
      els.matrixEmpty.hidden = true;
    }
    els.refreshBtn.classList.add("spinning");

    try {
      const [lessonsResponse, usersResponse] = await Promise.all([
        apiFetch("/lessons"),
        apiFetch("/users"),
      ]);
      if (!lessonsResponse.ok) throw new Error(extractErrorDetail(lessonsResponse.data));
      if (!usersResponse.ok) throw new Error(extractErrorDetail(usersResponse.data));
      state.lessons = Array.isArray(lessonsResponse.data) ? lessonsResponse.data : [];
      state.users = new Map(
        (Array.isArray(usersResponse.data) ? usersResponse.data : [])
          .map((user) => [user.id, user]),
      );
      state.loadError = null;
    } catch (error) {
      state.loadError = error.message || "Не удалось загрузить данные";
      if (!state.lessons.length) {
        state.lessons = [];
        state.users = new Map();
      }
    } finally {
      state.loading = false;
      els.refreshBtn.classList.remove("spinning");
      els.matrixLoading.hidden = true;
      renderAll();
    }
  }

  function resetFilters() {
    state.typeFilter = "ALL";
    state.search = "";
    state.showRescheduled = false;
    state.conflictLessonId = null;
    els.searchInput.value = "";
    els.showRescheduled.checked = false;
    renderAll();
  }

  // ---------------------------------------------------------------- Events

  els.prevWeek.addEventListener("click", () => {
    state.weekStart = addDays(state.weekStart, -7);
    state.conflictLessonId = null;
    renderAll();
  });

  els.nextWeek.addEventListener("click", () => {
    state.weekStart = addDays(state.weekStart, 7);
    state.conflictLessonId = null;
    renderAll();
  });

  els.todayBtn.addEventListener("click", () => {
    state.weekStart = startOfWeek(new Date());
    state.conflictLessonId = null;
    renderAll();
  });

  els.refreshBtn.addEventListener("click", async () => {
    await loadData({ silent: true });
    if (state.loadError) {
      showToast(`Не удалось обновить данные: ${state.loadError}`, "error");
      return;
    }
    showToast("Расписание обновлено", "info");
    if (state.selectedLessonId) {
      openLesson(state.selectedLessonId);
    }
  });

  els.collapseLegend.addEventListener("click", () => {
    state.legendCollapsed = !state.legendCollapsed;
    els.legendPanel.classList.toggle("collapsed", state.legendCollapsed);
    els.collapseLegend.textContent = state.legendCollapsed ? "Развернуть" : "Свернуть";
    els.collapseLegend.setAttribute("aria-expanded", String(!state.legendCollapsed));
  });

  els.typeFilters.addEventListener("click", (event) => {
    const button = event.target.closest("[data-type-filter]");
    if (!button) return;
    state.typeFilter = button.dataset.typeFilter;
    renderAll();
  });

  els.searchInput.addEventListener("input", (event) => {
    state.search = event.target.value;
    renderMatrix();
  });

  els.showRescheduled.addEventListener("change", (event) => {
    state.showRescheduled = event.target.checked;
    renderAll();
  });

  els.matrix.addEventListener("click", (event) => {
    const retry = event.target.closest("[data-retry-load]");
    if (retry) {
      loadData();
      return;
    }
    const card = event.target.closest(".lesson-card");
    if (!card) return;
    state.conflictLessonId = null;
    openLesson(card.dataset.lessonId);
  });

  els.emptyResetBtn.addEventListener("click", resetFilters);

  els.overlay.addEventListener("click", closeDrawer);

  els.drawerContent.addEventListener("click", async (event) => {
    if (event.target.closest("[data-close-drawer]")) {
      closeDrawer();
      return;
    }
    if (event.target.closest("[data-retry-detail]")) {
      if (state.selectedLessonId) openLesson(state.selectedLessonId);
      return;
    }
    const openButton = event.target.closest("[data-open-lesson]");
    if (openButton) {
      openLesson(openButton.dataset.openLesson);
      return;
    }
    if (event.target.closest("[data-open-reschedule]")) {
      const lesson = state.detail || state.lessons.find((item) => item.id === state.selectedLessonId);
      if (lesson) openRescheduleModal(lesson);
      return;
    }
    const copyButton = event.target.closest("[data-copy-id]");
    if (copyButton) {
      const copied = await copyText(copyButton.dataset.copyId);
      showToast(copied ? "ID урока скопирован" : "Не удалось скопировать ID", copied ? "success" : "error");
    }
  });

  document.querySelectorAll("[data-nav]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.nav === "schedule") {
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      showToast("В демо-прототипе доступен раздел «Моё расписание». Остальные разделы — за рамками задачи.", "info");
    });
  });

  els.modalClose.addEventListener("click", closeModal);
  els.modalCancel.addEventListener("click", closeModal);

  els.modalBackdrop.addEventListener("click", (event) => {
    if (event.target === els.modalBackdrop) closeModal();
  });

  els.quickTimes.addEventListener("click", (event) => {
    const button = event.target.closest("[data-quick]");
    if (!button) return;
    setQuickTime(button.dataset.quick);
  });

  els.regenKey.addEventListener("click", () => {
    els.idempotencyKey.value = generateIdempotencyKey();
    els.idempotencyKey.focus();
    els.idempotencyKey.select();
  });

  els.formError.addEventListener("click", (event) => {
    if (!event.target.closest("[data-show-conflict]")) return;
    const conflictId = state.conflictLessonId;
    state.modalSubmitting = false;
    closeModal();
    closeDrawer();
    if (conflictId) {
      window.setTimeout(() => {
        const card = document.querySelector(`.lesson-card[data-lesson-id="${conflictId}"]`);
        if (card) card.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
      }, 80);
    }
  });

  els.form.addEventListener("submit", submitReschedule);

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (els.modalBackdrop.classList.contains("open")) {
      closeModal();
    } else if (els.drawer.classList.contains("open")) {
      closeDrawer();
    }
  });

  // ------------------------------------------------------------------ Init

  const localTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  els.tzLabel.textContent = `время в ${localTimezone} (${tzOffsetLabel()})`;
  loadData();
})();
