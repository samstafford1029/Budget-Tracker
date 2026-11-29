/* Quick Budget — all app logic. Data is stored only on this device (localStorage). */
'use strict';
(function () {
  const STORE_KEY = 'quickBudget.data.v1';
  const HINT_KEY = 'quickBudget.installHintSeen';
  const DAY_MS = 86400000;
  const MAX_DIGITS = 9; // up to $9,999,999.99

  // ---------- Small helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const pad2 = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const todayStr = () => ymd(new Date());
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sum = list => list.reduce((t, e) => t + e.amount, 0);
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const MON = MONTHS.map(m => m.slice(0, 3));

  const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 });
  const money = cents => usd.format(cents / 100);
  const money0 = cents => usd0.format(Math.round(cents / 100));

  function parseDollars(str) {
    const clean = String(str).replace(/[$,\s]/g, '');
    if (clean === '') return NaN;
    if (!/^\d*\.?\d*$/.test(clean)) return NaN;
    const v = Number(clean);
    return Number.isFinite(v) ? Math.round(v * 100) : NaN;
  }

  function friendlyDate(s) {
    const t = new Date();
    if (s === ymd(t)) return 'Today';
    if (s === ymd(addDays(t, -1))) return 'Yesterday';
    if (s === ymd(addDays(t, 1))) return 'Tomorrow';
    const d = parseYmd(s);
    const base = `${MON[d.getMonth()]} ${d.getDate()}`;
    return d.getFullYear() === t.getFullYear() ? base : `${base}, ${d.getFullYear()}`;
  }

  // ---------- Data ----------
  function defaultData() {
    const exp = [
      ['🍔', 'Food', 300], ['🛒', 'Groceries', 400], ['🚗', 'Transport', 150], ['🛍️', 'Shopping', 150],
      ['🧾', 'Bills', 1000], ['🎉', 'Fun', 100], ['💊', 'Health', 50], ['📦', 'Other', 100]
    ];
    const inc = [['💼', 'Paycheck'], ['💡', 'Side Income'], ['💵', 'Other']];
    return {
      version: 1,
      categories: exp.map(([icon, name, b]) => ({ id: uid(), icon, name, budget: b * 100, archived: false })),
      incomeCategories: inc.map(([icon, name]) => ({ id: uid(), icon, name, archived: false })),
      entries: [],
      recurring: [],
      lastBackup: null,
      firstUse: new Date().toISOString()
    };
  }

  function isValidData(d) {
    return !!d && typeof d === 'object' &&
      Array.isArray(d.categories) && Array.isArray(d.incomeCategories) &&
      Array.isArray(d.entries) && Array.isArray(d.recurring);
  }

  function normalize(d) {
    d.version = 1;
    d.lastBackup = d.lastBackup || null;
    d.firstUse = d.firstUse || new Date().toISOString();
    return d;
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (isValidData(d)) return normalize(d);
      }
    } catch (e) { /* fall through to defaults */ }
    return defaultData();
  }

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(data));
      return true;
    } catch (e) {
      alert("Couldn't save your data. Your iPhone may be low on storage.");
      return false;
    }
  }

  let data = load();

  const catList = type => (type === 'income' ? data.incomeCategories : data.categories);
  const findCat = (type, id) => catList(type).find(c => c.id === id);
  const activeCats = type => catList(type).filter(c => !c.archived);
  const catOf = e => findCat(e.type, e.categoryId);
  const catName = e => { const c = catOf(e); return c ? c.name : 'Unknown'; };
  const catIcon = e => { const c = catOf(e); return c ? c.icon : '❔'; };

  // ---------- Recurring (monthly) ----------
  function firstNextDate(day, from = new Date()) {
    const y = from.getFullYear(), m = from.getMonth();
    return ymd(day >= from.getDate() ? new Date(y, m, day) : new Date(y, m + 1, day));
  }
  function nextMonthSameDay(s, day) {
    const d = parseYmd(s);
    return ymd(new Date(d.getFullYear(), d.getMonth() + 1, day));
  }
  function processRecurring() {
    const today = todayStr();
    let added = 0;
    for (const r of data.recurring) {
      let guard = 0;
      while (r.nextDate <= today && guard++ < 240) {
        data.entries.push({
          id: uid(), type: r.type, amount: r.amount, categoryId: r.categoryId,
          date: r.nextDate, writeOff: false, label: r.name, recurringId: r.id, createdAt: Date.now()
        });
        r.nextDate = nextMonthSameDay(r.nextDate, r.day);
        added++;
      }
    }
    if (added) save();
    return added;
  }

  // ---------- Toast ----------
  let toastTimer = null;
  function toast(msg, undoFn) {
    const t = $('#toast');
    $('#toastMsg').textContent = msg;
    const ub = $('#toastUndo');
    ub.hidden = !undoFn;
    ub.onclick = undoFn ? () => { hideToast(); undoFn(); } : null;
    t.hidden = false;
    requestAnimationFrame(() => t.classList.add('is-shown'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 4000);
  }
  function hideToast() {
    const t = $('#toast');
    clearTimeout(toastTimer);
    t.classList.remove('is-shown');
    setTimeout(() => { if (!t.classList.contains('is-shown')) t.hidden = true; }, 250);
  }

  // ---------- Bottom sheet ----------
  function openSheet(title, bodyHtml, onMount, onClose) {
    const root = $('#sheetRoot');
    root.innerHTML =
      `<div class="sheet-backdrop" data-close></div>
       <div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
         <div class="sheet-head">
           <button type="button" class="link-btn" data-close>Close</button>
           <h2>${esc(title)}</h2><span></span>
         </div>
         <div class="sheet-body">${bodyHtml}</div>
       </div>`;
    root.hidden = false;
    root._onClose = onClose || null;
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('is-open')));
    $$('[data-close]', root).forEach(el => { el.onclick = closeSheet; });
    if (onMount) onMount(root);
  }
  function closeSheet() {
    const root = $('#sheetRoot');
    if (root.hidden) return;
    root.classList.remove('is-open');
    if (document.activeElement) document.activeElement.blur();
    const cb = root._onClose; root._onClose = null;
    setTimeout(() => { if (!root.classList.contains('is-open')) { root.hidden = true; root.innerHTML = ''; } }, 260);
    if (cb) cb();
  }

  // ---------- Spending helpers ----------
  function monthBounds(d) {
    const s = new Date(d.getFullYear(), d.getMonth(), 1);
    const e = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    return { s: ymd(s), e: ymd(e) };
  }
  const inRange = (e, r) => e.date >= r.s && e.date <= r.e;
  function spentByCategory(range) {
    const out = {};
    for (const e of data.entries) {
      if (e.type === 'expense' && inRange(e, range)) out[e.categoryId] = (out[e.categoryId] || 0) + e.amount;
    }
    return out;
  }
  function budgetStatus(spent, budget) {
    if (!(budget > 0)) return '';
    if (spent > budget) return 'over';
    if (spent >= budget * 0.8) return 'warn';
    return '';
  }

  // =====================================================
  // LOG SCREEN
  // =====================================================
  const log = { type: 'expense', digits: '', catId: null, date: null, writeOff: false };
  const logCents = () => (log.digits ? parseInt(log.digits, 10) : 0);

  function renderLog() {
    $$('#typeSeg button').forEach(b => b.classList.toggle('is-on', b.dataset.type === log.type));

    const cents = logCents();
    const amt = $('#amountDisplay');
    amt.textContent = money(cents);
    amt.classList.toggle('is-zero', cents === 0);
    amt.classList.toggle('is-income', log.type === 'income' && cents > 0);

    const dateVal = log.date || todayStr();
    $('#dateLabel').textContent = '📅 ' + friendlyDate(dateVal);
    $('#dateInput').value = dateVal;
    $('#dateChip').classList.toggle('is-on', !!log.date && log.date !== todayStr());

    const wo = $('#writeOffChip');
    wo.hidden = log.type !== 'expense';
    wo.classList.toggle('is-on', log.writeOff);
    wo.setAttribute('aria-pressed', String(log.writeOff));
    wo.textContent = (log.writeOff ? '☑' : '☐') + ' Write-off';

    const cats = activeCats(log.type);
    if (log.catId && !cats.some(c => c.id === log.catId)) log.catId = null;
    const spent = log.type === 'expense' ? spentByCategory(monthBounds(new Date())) : {};

    $('#catGrid').innerHTML = cats.map(c => {
      let sub = '&nbsp;', cls = '';
      if (log.type === 'expense') {
        const s = spent[c.id] || 0;
        if (c.budget > 0) {
          const left = c.budget - s;
          sub = left >= 0 ? `${money0(left)} left` : `${money0(-left)} over`;
          cls = budgetStatus(s, c.budget);
        } else {
          sub = `${money0(s)} spent`;
        }
      }
      const sel = c.id === log.catId ? ' is-sel' : '';
      return `<button type="button" class="cat-btn${sel}" data-id="${esc(c.id)}" aria-pressed="${c.id === log.catId}">
        <span class="cat-icon">${esc(c.icon)}</span>
        <span class="cat-name">${esc(c.name)}</span>
        <span class="cat-left ${cls}">${sub}</span>
      </button>`;
    }).join('');

    $('#saveBtn').disabled = !(cents > 0 && log.catId);
  }

  function resetLog() {
    log.type = 'expense'; log.digits = ''; log.catId = null; log.date = null; log.writeOff = false;
  }

  function saveEntry() {
    const cents = logCents();
    if (!(cents > 0) || !log.catId) return;
    const entry = {
      id: uid(), type: log.type, amount: cents, categoryId: log.catId,
      date: log.date || todayStr(), writeOff: log.type === 'expense' && log.writeOff,
      label: '', createdAt: Date.now()
    };
    data.entries.push(entry);
    if (!save()) { data.entries.pop(); return; }
    resetLog();
    renderLog();
    toast('Saved ✓', () => {
      data.entries = data.entries.filter(e => e.id !== entry.id);
      save();
      renderAll();
      toast('Entry removed');
    });
  }

  function bindLog() {
    $('#typeSeg').addEventListener('click', e => {
      const b = e.target.closest('button[data-type]');
      if (!b || b.dataset.type === log.type) return;
      log.type = b.dataset.type; log.catId = null;
      if (log.type === 'income') log.writeOff = false;
      renderLog();
    });

    $('#keypad').addEventListener('click', e => {
      const b = e.target.closest('button[data-key]');
      if (!b) return;
      const k = b.dataset.key;
      if (k === 'back') log.digits = log.digits.slice(0, -1);
      else if (k === 'clear') log.digits = '';
      else {
        if (log.digits.length >= MAX_DIGITS) return;
        if (log.digits === '' && k === '0') return;
        log.digits += k;
      }
      renderLog();
    });

    $('#catGrid').addEventListener('click', e => {
      const b = e.target.closest('.cat-btn');
      if (!b) return;
      log.catId = b.dataset.id;
      renderLog();
    });

    $('#writeOffChip').addEventListener('click', () => { log.writeOff = !log.writeOff; renderLog(); });

    $('#dateInput').addEventListener('change', e => {
      const v = e.target.value;
      log.date = v && v !== todayStr() ? v : null;
      renderLog();
    });

    $('#saveBtn').addEventListener('click', saveEntry);
  }

  // =====================================================
  // DASHBOARD
  // =====================================================
  const dash = { view: 'month', offset: 0, q: '' };

  function periodRange(view, offset) {
    const now = new Date();
    let start, end, label;
    if (view === 'week') {
      start = addDays(now, -now.getDay() + offset * 7);
      end = addDays(start, 6);
      label = start.getMonth() === end.getMonth()
        ? `${MON[start.getMonth()]} ${start.getDate()} – ${end.getDate()}`
        : `${MON[start.getMonth()]} ${start.getDate()} – ${MON[end.getMonth()]} ${end.getDate()}`;
      if (end.getFullYear() !== now.getFullYear()) label += `, ${end.getFullYear()}`;
    } else if (view === 'month') {
      start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
      end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
      label = `${MONTHS[start.getMonth()]} ${start.getFullYear()}`;
    } else {
      start = new Date(now.getFullYear() + offset, 0, 1);
      end = new Date(start.getFullYear(), 11, 31);
      label = String(start.getFullYear());
    }
    return { start, end, s: ymd(start), e: ymd(end), label };
  }

  function renderDash() {
    const r = periodRange(dash.view, dash.offset);
    $$('#viewSeg button').forEach(b => b.classList.toggle('is-on', b.dataset.view === dash.view));
    $('#periodLabel').textContent = r.label;
    $('#nextPeriod').disabled = dash.offset >= 0;
    $('#backupBanner').hidden = !needsBackupReminder();

    const inPeriod = data.entries.filter(e => inRange(e, r));
    const income = sum(inPeriod.filter(e => e.type === 'income'));
    const spent = sum(inPeriod.filter(e => e.type === 'expense'));
    const left = income - spent;
    $('#sumIncome').textContent = money(income);
    $('#sumSpent').textContent = money(spent);
    const leftEl = $('#sumLeft');
    leftEl.textContent = money(left);
    leftEl.classList.toggle('neg', left < 0);
    leftEl.classList.toggle('pos', left > 0);

    renderChart(r, inPeriod);
    renderCatBars(inPeriod);
    renderWriteOffs(r);
    renderList(inPeriod);
  }

  function renderChart(r, entries) {
    const exp = entries.filter(e => e.type === 'expense');
    let buckets, labels, todayIdx = -1;
    const today = todayStr();
    if (dash.view === 'year') {
      buckets = new Array(12).fill(0);
      exp.forEach(e => { buckets[parseInt(e.date.slice(5, 7), 10) - 1] += e.amount; });
      labels = MON.map(m => m[0]);
      if (r.start.getFullYear() === new Date().getFullYear()) todayIdx = new Date().getMonth();
    } else {
      const days = [];
      for (let d = new Date(r.start); d <= r.end; d = addDays(d, 1)) days.push(ymd(d));
      const idx = {};
      days.forEach((d, i) => { idx[d] = i; });
      buckets = days.map(() => 0);
      exp.forEach(e => { if (idx[e.date] !== undefined) buckets[idx[e.date]] += e.amount; });
      todayIdx = days.indexOf(today);
      labels = dash.view === 'week'
        ? ['S', 'M', 'T', 'W', 'T', 'F', 'S']
        : days.map((d, i) => ([0, 6, 13, 20, 27].includes(i) ? String(i + 1) : ''));
    }

    const W = 340, H = 150, top = 20, bottom = 18, chartH = H - top - bottom;
    const n = buckets.length, slot = W / n;
    const bw = Math.max(3, slot * (dash.view === 'month' ? 0.66 : 0.56));
    const max = Math.max(0, ...buckets);
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Spending chart">`;
    svg += `<line class="chart-axis" x1="0" x2="${W}" y1="${top + chartH + 0.5}" y2="${top + chartH + 0.5}"/>`;
    if (max === 0) {
      svg += `<text class="chart-empty" x="${W / 2}" y="${top + chartH / 2 + 4}" text-anchor="middle">No spending in this period</text>`;
    } else {
      svg += `<text class="chart-max" x="0" y="11">Highest: ${esc(money0(max))}</text>`;
      buckets.forEach((v, i) => {
        if (v <= 0) return;
        const h = Math.max(2, (v / max) * chartH);
        const x = i * slot + (slot - bw) / 2;
        const y = top + chartH - h;
        const rx = Math.min(4, bw / 2);
        svg += `<rect class="chart-bar${i === todayIdx ? ' is-today' : ''}" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${bw.toFixed(2)}" height="${h.toFixed(2)}" rx="${rx}"><title>${esc(money(v))}</title></rect>`;
      });
    }
    labels.forEach((l, i) => {
      if (l) svg += `<text class="chart-label" x="${(i * slot + slot / 2).toFixed(2)}" y="${H - 4}" text-anchor="middle">${l}</text>`;
    });
    svg += '</svg>';
    $('#chart').innerHTML = svg;
  }

  function renderCatBars(entries) {
    const spentBy = {};
    entries.filter(e => e.type === 'expense').forEach(e => { spentBy[e.categoryId] = (spentBy[e.categoryId] || 0) + e.amount; });
    let html = '';
    if (dash.view === 'month') {
      $('#catHeading').textContent = 'Budgets';
      const cats = data.categories.filter(c => !c.archived || spentBy[c.id]);
      html = cats.map(c => {
        const s = spentBy[c.id] || 0;
        const b = c.archived ? 0 : c.budget;
        const status = budgetStatus(s, b);
        let right, sub, pct, fillCls;
        if (b > 0) {
          right = s <= b ? `${money(b - s)} left` : `${money(s - b)} over`;
          sub = `${money(s)} of ${money(b)}`;
          pct = Math.min(100, (s / b) * 100);
          fillCls = status;
        } else {
          right = 'No budget';
          sub = `${money(s)} spent`;
          pct = s > 0 ? 100 : 0;
          fillCls = 'neutral';
        }
        return `<div class="cat-row">
          <div class="cat-row-top"><span class="cat-row-name">${esc(c.icon)} ${esc(c.name)}</span><span class="cat-row-right ${status}">${right}</span></div>
          <div class="cat-row-sub">${sub}</div>
          <div class="track"><div class="fill ${fillCls}" style="width:${pct.toFixed(1)}%"></div></div>
        </div>`;
      }).join('');
    } else {
      $('#catHeading').textContent = 'By category';
      const cats = data.categories.filter(c => spentBy[c.id]).sort((a, b) => spentBy[b.id] - spentBy[a.id]);
      const max = Math.max(0, ...cats.map(c => spentBy[c.id]));
      html = cats.map(c => {
        const s = spentBy[c.id];
        return `<div class="cat-row">
          <div class="cat-row-top"><span class="cat-row-name">${esc(c.icon)} ${esc(c.name)}</span><span class="cat-row-right">${money(s)}</span></div>
          <div class="track"><div class="fill neutral" style="width:${(max ? (s / max) * 100 : 0).toFixed(1)}%"></div></div>
        </div>`;
      }).join('');
    }
    $('#catBars').innerHTML = html || '<div class="empty-note">No spending in this period.</div>';
  }

  function renderWriteOffs(r) {
    const wo = data.entries.filter(e => e.type === 'expense' && e.writeOff);
    const year = r.end.getFullYear();
    const isThisYear = year === new Date().getFullYear();
    const yearTotal = sum(wo.filter(e => e.date.startsWith(year + '-')));
    const rows = [];
    if (dash.view !== 'year') {
      const name = dash.view === 'week'
        ? (dash.offset === 0 ? 'This week' : 'That week')
        : (dash.offset === 0 ? 'This month' : MONTHS[r.start.getMonth()]);
      rows.push([name, sum(wo.filter(e => inRange(e, r)))]);
    }
    rows.push([isThisYear ? `${year} so far` : `${year} total`, yearTotal]);
    $('#writeOffs').innerHTML = rows.map(([k, v]) =>
      `<div class="row"><div class="row-main"><div class="row-text"><div class="row-title">${esc(k)}</div></div><div class="row-val">${money(v)}</div></div></div>`
    ).join('');
  }

  function entryMatches(e, q) {
    if (catName(e).toLowerCase().includes(q)) return true;
    if ((e.label || '').toLowerCase().includes(q)) return true;
    const qNum = q.replace(/[$,\s]/g, '');
    if (qNum && /^\d*\.?\d*$/.test(qNum) && /\d/.test(qNum)) {
      if ((e.amount / 100).toFixed(2).startsWith(qNum)) return true;
    }
    return false;
  }

  function renderList(inPeriod) {
    const q = dash.q.trim().toLowerCase();
    let list, meta;
    if (q) {
      list = data.entries.filter(e => entryMatches(e, q));
      meta = `${list.length} result${list.length === 1 ? '' : 's'} across all time`;
    } else {
      list = inPeriod;
      meta = list.length ? 'Tap an entry to edit or delete it.' : 'No entries in this period yet.';
    }
    list = [...list].sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
    $('#listMeta').textContent = meta;
    $('#entryList').innerHTML = list.map(e => {
      const title = e.label ? `${esc(catName(e))} · ${esc(e.label)}` : esc(catName(e));
      const badges = (e.recurringId ? '<span class="badge">↻</span>' : '') + (e.writeOff ? '<span class="badge">Write-off</span>' : '');
      const amt = e.type === 'income' ? `+${money(e.amount)}` : money(e.amount);
      return `<button type="button" class="row row-main" data-entry="${esc(e.id)}">
        <span class="row-icon">${esc(catIcon(e))}</span>
        <span class="row-text"><span class="row-title" style="display:block">${title}</span><span class="row-sub" style="display:block">${esc(friendlyDate(e.date))}${badges}</span></span>
        <span class="row-val ${e.type === 'income' ? 'income' : ''}">${amt}</span>
      </button>`;
    }).join('');
  }

  function openEntrySheet(id) {
    const e = data.entries.find(x => x.id === id);
    if (!e) return;
    const cats = catList(e.type).filter(c => !c.archived || c.id === e.categoryId);
    const opts = cats.map(c => `<option value="${esc(c.id)}"${c.id === e.categoryId ? ' selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('');
    const body = `
      <label class="field"><span>Amount ($)</span><input id="fAmount" inputmode="decimal" autocomplete="off" value="${(e.amount / 100).toFixed(2)}"></label>
      <label class="field"><span>Category</span><select id="fCat">${opts}</select></label>
      <label class="field"><span>Date</span><input id="fDate" type="date" value="${esc(e.date)}"></label>
      ${e.type === 'expense' ? `<label class="field toggle"><span>Write-off</span><input id="fWO" type="checkbox"${e.writeOff ? ' checked' : ''}></label>` : ''}
      ${e.recurringId ? `<p class="form-note">↻ Added automatically by the recurring item “${esc(e.label)}”.</p>` : ''}
      <button type="button" class="btn primary" id="fSave">Save changes</button>
      <button type="button" class="btn danger" id="fDelete">Delete entry</button>`;
    openSheet(e.type === 'income' ? 'Edit income' : 'Edit expense', body, root => {
      $('#fSave', root).onclick = () => {
        const cents = parseDollars($('#fAmount', root).value);
        if (!(cents > 0)) { alert('Enter an amount greater than $0.'); return; }
        if (cents > 999999999) { alert('That amount is too large.'); return; }
        const date = $('#fDate', root).value;
        if (!date) { alert('Pick a date.'); return; }
        e.amount = cents;
        e.categoryId = $('#fCat', root).value;
        e.date = date;
        if (e.type === 'expense') e.writeOff = $('#fWO', root).checked;
        save(); closeSheet(); renderAll(); toast('Changes saved');
      };
      $('#fDelete', root).onclick = () => {
        if (!confirm('Delete this entry? This can’t be undone.')) return;
        data.entries = data.entries.filter(x => x.id !== e.id);
        save(); closeSheet(); renderAll(); toast('Entry deleted');
      };
    });
  }

  function bindDash() {
    $('#viewSeg').addEventListener('click', e => {
      const b = e.target.closest('button[data-view]');
      if (!b) return;
      dash.view = b.dataset.view; dash.offset = 0;
      renderDash();
    });
    $('#prevPeriod').addEventListener('click', () => { dash.offset -= 1; renderDash(); });
    $('#nextPeriod').addEventListener('click', () => { if (dash.offset < 0) { dash.offset += 1; renderDash(); } });
    $('#searchInput').addEventListener('input', e => { dash.q = e.target.value; renderDash(); });
    $('#entryList').addEventListener('click', e => {
      const b = e.target.closest('[data-entry]');
      if (b) openEntrySheet(b.dataset.entry);
    });
    $('#bannerBackup').addEventListener('click', backupNow);
  }

  // =====================================================
  // SETTINGS
  // =====================================================
  function catRowsHtml(type) {
    const cats = activeCats(type);
    return cats.map((c, i) => `
      <div class="row">
        <button type="button" class="row-main" data-action="editCat" data-type="${type}" data-id="${esc(c.id)}">
          <span class="row-icon">${esc(c.icon)}</span>
          <span class="row-text"><span class="row-title" style="display:block">${esc(c.name)}</span></span>
          ${type === 'expense' ? `<span class="row-val muted">${c.budget > 0 ? money0(c.budget) + '/mo' : 'No budget'}</span>` : ''}
        </button>
        <div class="reorder">
          <button type="button" data-action="up" data-type="${type}" data-id="${esc(c.id)}" aria-label="Move ${esc(c.name)} up"${i === 0 ? ' disabled' : ''}>↑</button>
          <button type="button" data-action="down" data-type="${type}" data-id="${esc(c.id)}" aria-label="Move ${esc(c.name)} down"${i === cats.length - 1 ? ' disabled' : ''}>↓</button>
        </div>
      </div>`).join('') +
      `<button type="button" class="row row-action" data-action="addCat" data-type="${type}">＋ Add category</button>`;
  }

  function renderSettings() {
    const rec = data.recurring.map(r => {
      const c = findCat(r.type, r.categoryId);
      return `<button type="button" class="row row-main" data-action="editRec" data-id="${esc(r.id)}">
        <span class="row-icon">${esc(c ? c.icon : '↻')}</span>
        <span class="row-text"><span class="row-title" style="display:block">${esc(r.name)}</span>
          <span class="row-sub" style="display:block">${r.type === 'income' ? 'Income' : 'Expense'} · day ${r.day} · next ${esc(friendlyDate(r.nextDate))}</span></span>
        <span class="row-val ${r.type === 'income' ? 'income' : ''}">${r.type === 'income' ? '+' : ''}${money(r.amount)}</span>
      </button>`;
    }).join('');

    const lastBackup = data.lastBackup
      ? new Date(data.lastBackup).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
      : 'never';

    $('#settings').innerHTML = `
      <h1 class="page-title">Settings</h1>

      <h3 class="section-h">Expense categories &amp; monthly budgets</h3>
      <div class="card list">${catRowsHtml('expense')}</div>
      <p class="hint">Tap a category to rename it, change its icon or budget, or delete it. Budgets reset on the 1st of each month. 6–9 categories fit best on the Log screen.</p>

      <h3 class="section-h">Income categories</h3>
      <div class="card list">${catRowsHtml('income')}</div>

      <h3 class="section-h">Recurring (monthly)</h3>
      <div class="card list">${rec}<button type="button" class="row row-action" data-action="addRec">＋ Add recurring item</button></div>
      <p class="hint">Added automatically the next time you open the app on or after its day.</p>

      <h3 class="section-h">Your data</h3>
      <div class="card list">
        <button type="button" class="row row-action" data-action="exportAll">Export all entries (CSV)</button>
        <button type="button" class="row row-action" data-action="exportWO">Export write-offs (CSV)</button>
        <button type="button" class="row row-action" data-action="backup">Back up now</button>
        <button type="button" class="row row-action" data-action="restore">Restore from backup…</button>
      </div>
      <p class="hint">Last backup: ${esc(lastBackup)}. Your data is stored only on this iPhone. Save backups to Files or iCloud Drive.</p>
      <div class="bottom-space"></div>`;
  }

  function moveCat(type, id, dir) {
    const list = catList(type);
    const i = list.findIndex(c => c.id === id);
    if (i < 0) return;
    let j = i + dir;
    while (j >= 0 && j < list.length && list[j].archived) j += dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    save(); renderAll();
  }

  function openCatSheet(type, id) {
    const isNew = !id;
    const c = isNew ? { icon: type === 'income' ? '💵' : '🏷️', name: '', budget: 0 } : findCat(type, id);
    if (!c) return;
    const body = `
      <label class="field"><span>Icon (one emoji)</span><input id="cIcon" maxlength="16" autocomplete="off" value="${esc(c.icon)}"></label>
      <label class="field"><span>Name</span><input id="cName" maxlength="20" autocomplete="off" value="${esc(c.name)}" placeholder="e.g. Coffee"></label>
      ${type === 'expense' ? `<label class="field"><span>Monthly budget ($) — leave 0 for no budget</span><input id="cBudget" inputmode="decimal" autocomplete="off" value="${(c.budget / 100).toFixed(2)}"></label>` : ''}
      <button type="button" class="btn primary" id="cSave">${isNew ? 'Add category' : 'Save changes'}</button>
      ${isNew ? '' : '<button type="button" class="btn danger" id="cDelete">Delete category</button>'}`;
    openSheet(isNew ? 'New category' : 'Edit category', body, root => {
      $('#cSave', root).onclick = () => {
        const name = $('#cName', root).value.trim();
        if (!name) { alert('Give the category a name.'); return; }
        const icon = $('#cIcon', root).value.trim() || (type === 'income' ? '💵' : '🏷️');
        let budget = 0;
        if (type === 'expense') {
          const raw = $('#cBudget', root).value.trim();
          budget = raw === '' ? 0 : parseDollars(raw);
          if (!(budget >= 0)) { alert('Enter a budget amount, or 0 for no budget.'); return; }
        }
        if (isNew) {
          const nc = { id: uid(), icon, name, archived: false };
          if (type === 'expense') nc.budget = budget;
          catList(type).push(nc);
        } else {
          c.icon = icon; c.name = name;
          if (type === 'expense') c.budget = budget;
        }
        save(); closeSheet(); renderAll(); toast(isNew ? 'Category added' : 'Category saved');
      };
      const del = $('#cDelete', root);
      if (del) del.onclick = () => {
        if (activeCats(type).length <= 1) { alert('You need at least one category.'); return; }
        const usedBy = data.recurring.filter(r => r.type === type && r.categoryId === c.id);
        if (usedBy.length) { alert(`“${usedBy[0].name}” (recurring) uses this category. Change or delete that recurring item first.`); return; }
        if (!confirm(`Delete “${c.name}”? Past entries keep this category in your history.`)) return;
        c.archived = true;
        save(); closeSheet(); renderAll(); toast('Category deleted');
      };
    });
  }

  function openRecurringSheet(id) {
    const isNew = !id;
    const r = isNew
      ? { name: '', type: 'expense', amount: 0, categoryId: null, day: Math.min(28, new Date().getDate()) }
      : data.recurring.find(x => x.id === id);
    if (!r) return;
    const dayOpts = Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}"${i + 1 === r.day ? ' selected' : ''}>${i + 1}</option>`).join('');
    const body = `
      <label class="field"><span>Name</span><input id="rName" maxlength="30" autocomplete="off" value="${esc(r.name)}" placeholder="e.g. Rent, Netflix"></label>
      <label class="field"><span>Type</span><select id="rType">
        <option value="expense"${r.type === 'expense' ? ' selected' : ''}>Expense</option>
        <option value="income"${r.type === 'income' ? ' selected' : ''}>Income</option>
      </select></label>
      <label class="field"><span>Amount ($)</span><input id="rAmount" inputmode="decimal" autocomplete="off" value="${r.amount ? (r.amount / 100).toFixed(2) : ''}" placeholder="0.00"></label>
      <label class="field"><span>Category</span><select id="rCat"></select></label>
      <label class="field"><span>Day of the month</span><select id="rDay">${dayOpts}</select></label>
      <p class="form-note" id="rNext"></p>
      <button type="button" class="btn primary" id="rSave">${isNew ? 'Add recurring item' : 'Save changes'}</button>
      ${isNew ? '' : '<button type="button" class="btn danger" id="rDelete">Delete recurring item</button>'}`;

    openSheet(isNew ? 'New recurring item' : 'Edit recurring item', body, root => {
      const typeSel = $('#rType', root), catSel = $('#rCat', root), daySel = $('#rDay', root);
      const fillCats = keep => {
        const cats = activeCats(typeSel.value);
        catSel.innerHTML = cats.map(c => `<option value="${esc(c.id)}"${c.id === keep ? ' selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('');
      };
      const computeNext = () => {
        const day = parseInt(daySel.value, 10);
        if (isNew) return firstNextDate(day);
        const nd = parseYmd(r.nextDate);
        return ymd(new Date(nd.getFullYear(), nd.getMonth(), day));
      };
      const showNext = () => {
        const next = computeNext();
        $('#rNext', root).textContent = next <= todayStr()
          ? 'This month’s entry will be added right away.'
          : `${isNew ? 'First' : 'Next'} entry: ${friendlyDate(next)}.`;
      };
      fillCats(r.categoryId);
      showNext();
      typeSel.onchange = () => fillCats(null);
      daySel.onchange = showNext;

      $('#rSave', root).onclick = () => {
        const name = $('#rName', root).value.trim();
        if (!name) { alert('Give it a name, like “Rent”.'); return; }
        const cents = parseDollars($('#rAmount', root).value);
        if (!(cents > 0)) { alert('Enter an amount greater than $0.'); return; }
        if (cents > 999999999) { alert('That amount is too large.'); return; }
        const categoryId = catSel.value;
        if (!categoryId) { alert('Pick a category.'); return; }
        const day = parseInt(daySel.value, 10);
        const nextDate = computeNext();
        if (isNew) {
          data.recurring.push({ id: uid(), name, type: typeSel.value, amount: cents, categoryId, day, nextDate });
        } else {
          Object.assign(r, { name, type: typeSel.value, amount: cents, categoryId, day, nextDate });
        }
        const added = processRecurring();
        save(); closeSheet(); renderAll();
        toast(added ? `Saved · ${added} entr${added === 1 ? 'y' : 'ies'} added` : 'Recurring item saved');
      };
      const del = $('#rDelete', root);
      if (del) del.onclick = () => {
        if (!confirm(`Delete “${r.name}”? Entries it already added will stay.`)) return;
        data.recurring = data.recurring.filter(x => x.id !== r.id);
        save(); closeSheet(); renderAll(); toast('Recurring item deleted');
      };
    });
  }

  // ---------- Export / backup / restore ----------
  async function shareOrDownload(filename, mime, text) {
    const blob = new Blob([text], { type: mime });
    let file = null;
    try { file = new File([blob], filename, { type: mime }); } catch (e) { file = null; }
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: filename });
        return true;
      } catch (err) {
        if (err && err.name === 'AbortError') return false; // user cancelled
        // otherwise fall back to a download below
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    return true;
  }

  function csvCell(v) {
    let s = String(v);
    if (/^[=+\-@]/.test(s)) s = "'" + s; // stop spreadsheets treating text as formulas
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function toCSV(entries) {
    const rows = [['Date', 'Type', 'Category', 'Amount', 'Write-off', 'Label']];
    [...entries].sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || 0) - (b.createdAt || 0)).forEach(e => {
      rows.push([e.date, e.type === 'income' ? 'Income' : 'Expense', catName(e), (e.amount / 100).toFixed(2), e.writeOff ? 'Yes' : 'No', e.label || '']);
    });
    return rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  async function exportCSV(writeOffsOnly) {
    const list = writeOffsOnly ? data.entries.filter(e => e.type === 'expense' && e.writeOff) : data.entries;
    if (!list.length) { alert(writeOffsOnly ? 'No write-offs to export yet.' : 'Nothing to export yet.'); return; }
    const name = `quick-budget-${writeOffsOnly ? 'write-offs' : 'all'}-${todayStr()}.csv`;
    await shareOrDownload(name, 'text/csv', toCSV(list));
  }

  async function backupNow() {
    const payload = JSON.stringify({ app: 'quick-budget', version: 1, exportedAt: new Date().toISOString(), data }, null, 2);
    const ok = await shareOrDownload(`quick-budget-backup-${todayStr()}.json`, 'application/json', payload);
    if (ok) {
      data.lastBackup = new Date().toISOString();
      save(); renderAll(); toast('Backup saved');
    }
  }

  function needsBackupReminder() {
    if (!data.entries.length) return false;
    const ref = new Date(data.lastBackup || data.firstUse).getTime();
    return Date.now() - ref > 30 * DAY_MS;
  }

  function startRestore() {
    const input = $('#restoreInput');
    input.value = '';
    input.click();
  }
  function handleRestoreFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      let obj;
      try { obj = JSON.parse(String(reader.result)); } catch (e) { obj = null; }
      const d = obj && (obj.data || obj);
      if (!isValidData(d)) { alert('That file isn’t a Quick Budget backup.'); return; }
      const when = obj.exportedAt ? new Date(obj.exportedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'that file';
      if (!confirm(`Replace ALL data on this iPhone with the backup from ${when} (${d.entries.length} entries)? This can’t be undone.`)) return;
      data = normalize(d);
      save();
      processRecurring();
      resetLog();
      renderAll();
      toast('Backup restored');
    };
    reader.onerror = () => alert('Couldn’t read that file.');
    reader.readAsText(file);
  }

  function bindSettings() {
    $('#settings').addEventListener('click', e => {
      const b = e.target.closest('[data-action]');
      if (!b || b.disabled) return;
      const { action, type, id } = b.dataset;
      switch (action) {
        case 'editCat': openCatSheet(type, id); break;
        case 'addCat': openCatSheet(type, null); break;
        case 'up': moveCat(type, id, -1); break;
        case 'down': moveCat(type, id, 1); break;
        case 'editRec': openRecurringSheet(id); break;
        case 'addRec': openRecurringSheet(null); break;
        case 'exportAll': exportCSV(false); break;
        case 'exportWO': exportCSV(true); break;
        case 'backup': backupNow(); break;
        case 'restore': startRestore(); break;
      }
    });
    $('#restoreInput').addEventListener('change', e => handleRestoreFile(e.target.files && e.target.files[0]));
  }

  // =====================================================
  // TABS / APP LIFECYCLE
  // =====================================================
  let currentTab = 'log';
  function showTab(name) {
    currentTab = name;
    $$('.tab').forEach(s => s.classList.toggle('is-active', s.id === 'tab-' + name));
    $$('.tabbar button').forEach(b => {
      const on = b.dataset.tab === name;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-current', on ? 'page' : 'false');
    });
    renderAll();
  }
  function renderAll() {
    renderLog();
    if (currentTab === 'dash') renderDash();
    if (currentTab === 'settings') renderSettings();
  }

  function maybeShowInstallHint() {
    const standalone = window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    if (standalone) return;
    let seen = false;
    try { seen = localStorage.getItem(HINT_KEY) === '1'; } catch (e) { /* ignore */ }
    if (seen) return;
    openSheet('Add to your Home Screen', `
      <p>For the full app experience, install Quick Budget:</p>
      <ol>
        <li>Tap the <b>Share</b> button in Safari (the square with an arrow — on newer iPhones it may be inside the <b>•••</b> menu).</li>
        <li>Scroll down and tap <b>Add to Home Screen</b>.</li>
        <li>Make sure <b>Open as Web App</b> is on (if shown), then tap <b>Add</b>.</li>
        <li>Open Quick Budget from its new Home Screen icon.</li>
      </ol>
      <p class="muted">Important: entries you make here in Safari are stored separately from the Home Screen app. Log from the Home Screen icon.</p>
      <button type="button" class="btn primary" data-close>Got it</button>`,
      root => { $$('[data-close]', root).forEach(el => { el.onclick = closeSheet; }); },
      () => { try { localStorage.setItem(HINT_KEY, '1'); } catch (e) { /* ignore */ } });
  }

  function init() {
    save(); // persist defaults on first run
    const added = processRecurring();
    bindLog();
    bindDash();
    bindSettings();
    $$('.tabbar button').forEach(b => b.addEventListener('click', () => showTab(b.dataset.tab)));
    renderAll();
    if (added) toast(`${added} recurring entr${added === 1 ? 'y' : 'ies'} added`);

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      const n = processRecurring();
      renderAll();
      if (n) toast(`${n} recurring entr${n === 1 ? 'y' : 'ies'} added`);
    });

    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
    }
    maybeShowInstallHint();
  }

  init();
})();
