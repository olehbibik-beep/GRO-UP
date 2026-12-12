import { firebaseConfig } from './firebase-config.js';
import { formatQuantity, needsStock, parseQuantity } from './stock.js?v=4';
import { setupPhotos } from './photo-ui.js?v=4';
import { setupLabelCapture } from './label-ui.js?v=4';
import { compareMovements, defaultPeriods, makeTable, printDocument, printLabels, reportPeriod } from './reports.js?v=4';
import { locale, setupLanguage, t } from './language.js';
import { setupThumbnails } from './thumbnails.js';

const byId = id => document.getElementById(id);
const workspace = byId('workspace');
const itemForm = byId('item-form');
const moveForm = byId('move-form');
const itemDialog = byId('item-dialog');
const moveDialog = byId('move-dialog');
const reportForm = byId('report-form');
const labelSelection = new Set();
const phoneLayout = matchMedia('(max-width: 640px), (max-width: 900px) and (hover: none) and (pointer: coarse)');
const messages = {
    'permission-denied': 'Доступ к складу закрыт. Обратитесь к администратору.',
    unavailable: 'Нет связи со складом. Проверьте интернет и повторите.',
    aborted: 'Остаток изменился одновременно с вашей операцией. Повторите ещё раз.',
    'auth/configuration-not-found': 'Вход через Google для склада ещё не настроен.',
    'auth/operation-not-allowed': 'Вход через Google для склада ещё не включён.',
    'auth/popup-blocked': 'Разрешите всплывающее окно для входа через Google.',
    'auth/unauthorized-domain': 'Вход через Google для этого адреса ещё не настроен.',
    'auth/network-request-failed': 'Нет связи с Google. Проверьте интернет и повторите.'
};
const pageSize = 35;
let collator;
let dateFormat;

let store;
let session = 0;
let products = new Map();
let itemsLoaded = false;
let editingSku;
let editRevision;
let editId;
let move;
let stopWatchingMember;
let stopWatchingItems;
let stopWatchingHistory;
let stopWatchingReceipts;
let receipts = [];
let receiptsMessage = 'Загружаем поступления…';
let historyEntries = [];
let cursors = [null];
let nextCursor;
let view = 'home';
let reportGeneration = 0;
let reportEntries;
const texts = new Map();
const thumbnails = setupThumbnails({ byId, getStore: () => store });
const photos = setupPhotos({
    byId, getStore: () => store, getProducts: () => products, openMovement,
    openNewItem: photo => openItem(undefined, photo), showMessage, errorText,
    enlarge: thumbnails.open,
    onPhotoSaved(sku) {
        thumbnails.invalidate(sku);
        renderItems();
        if (view === 'home') renderDashboard();
    }
});
const labelCapture = setupLabelCapture(itemForm, byId, showMessage);
const reportColumns = ['Товар', 'Приход 1', 'Приход 2', 'Разница', 'Расход 1', 'Расход 2', 'Остаток сейчас'];

function showMessage(id, message) {
    const element = byId(id);
    texts.set(id, message);
    element.textContent = t(message);
    element.hidden = !message;
}

function errorText(error) {
    if (!error.code) return error.message;
    return messages[error.code] || 'Не удалось выполнить действие. Повторите попытку.';
}

function readableStock(value, unit) {
    return `${formatQuantity(value)} ${unit}`;
}

function fill(row, field, content) {
    const element = row.querySelector(`[data-${field}]`);
    element.textContent = content;
    return element;
}

function sortedProducts() {
    return [...products.values()].sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.id, b.id));
}

function dashboardRow({ name, description, amount, detail, sku }) {
    const row = document.createElement('li');
    row.className = 'dashboard-row';
    const group = document.createElement('div');
    group.className = 'catalog-product';
    if (sku) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'product-thumb';
        button.dataset.productThumb = sku;
        button.hidden = true;
        group.append(button);
    }
    const text = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = name;
    const meta = document.createElement('span');
    meta.className = 'meta muted';
    meta.textContent = description;
    text.append(title, meta);
    group.append(text);
    const value = document.createElement('div');
    value.className = 'dashboard-value';
    const quantity = document.createElement('strong');
    quantity.textContent = amount;
    value.append(quantity);
    if (detail) {
        const stamp = document.createElement('time');
        stamp.className = 'meta muted';
        stamp.dateTime = detail.toISOString();
        stamp.textContent = dateFormat.format(detail);
        value.append(stamp);
    }
    row.append(group, value);
    return row;
}

function renderDashboard() {
    const stock = sortedProducts().slice(0, 6);
    const rows = stock.map(item => dashboardRow({
        name: item.name, description: [item.id, item.shelf].filter(Boolean).join(' · '),
        amount: readableStock(item.stock, item.unit), sku: item.id
    }));
    byId('home-stock').replaceChildren(...rows);
    rows.forEach((row, index) => thumbnails.observe(row.querySelector('[data-product-thumb]'), stock[index]));
    showMessage('home-stock-empty', rows.length ? '' : itemsLoaded ? 'Список пуст. Добавьте первый товар.' : 'Загружаем товары…');
    byId('home-receipts').replaceChildren(...receipts.map(entry => dashboardRow({
        name: products.get(entry.sku)?.name || entry.name,
        description: entry.sku, amount: `+${readableStock(entry.amount, entry.unit)}`, detail: entry.createdAt.toDate()
    })));
    showMessage('home-receipts-empty', receipts.length ? '' : receiptsMessage);
}

function renderItems() {
    const all = sortedProducts();
    const search = byId('item-search').value.trim().toLocaleLowerCase();
    const lowOnly = byId('low-only').checked;
    const visible = all.filter(item => (!lowOnly || needsStock(item))
        && [item.name, item.id, item.shelf || ''].some(value => value.toLocaleLowerCase().includes(search)));
    byId('item-count').textContent = itemsLoaded ? all.length : '—';
    byId('stock-count').textContent = itemsLoaded ? all.filter(item => item.stock > 0).length : '—';
    byId('low-count').textContent = itemsLoaded ? all.filter(needsStock).length : '—';
    byId('print-stock').disabled = all.length === 0;

    const rows = visible.map(item => {
        const row = byId('item-template').content.firstElementChild.cloneNode(true);
        row.dataset.sku = item.id;
        const label = row.querySelector('[data-label-select]');
        label.checked = labelSelection.has(item.id);
        label.setAttribute('aria-label', t('Печатать наклейку для {name}', { name: item.name }));
        fill(row, 'name', item.name);
        fill(row, 'sku', item.id);
        fill(row, 'shelf', item.shelf || '').hidden = !item.shelf;
        fill(row, 'minimum', item.minimum ? t('Мин. {amount}', { amount: readableStock(item.minimum, item.unit) }) : '');
        fill(row, 'stock', readableStock(item.stock, item.unit)).classList.toggle('stock-low', needsStock(item));
        row.querySelector('[data-action="out"]').disabled = item.stock === 0;
        const edit = row.querySelector('[data-action="edit"]');
        edit.setAttribute('aria-label', t('Редактировать {name}', { name: item.name }));
        edit.title = t('Редактировать товар');
        return row;
    });

    byId('item-rows').replaceChildren(...rows);
    rows.forEach((row, index) => thumbnails.observe(row.querySelector('[data-product-thumb]'), visible[index]));
    let empty = 'Загружаем товары…';
    if (itemsLoaded) empty = all.length ? 'Товары не найдены.' : 'Список пуст. Добавьте первый товар.';
    showMessage('items-empty', rows.length ? '' : empty);
    updatePrintButton();
}

function updatePrintButton() {
    const button = byId('print-labels');
    button.disabled = labelSelection.size === 0;
    button.textContent = labelSelection.size ? t('Наклейки ({count})', { count: labelSelection.size }) : t('Наклейки');
}

function describeEdit({ before, after }) {
    if (!before) return [after.shelf, after.unit].filter(Boolean).join(' · ');
    const changed = [];
    if (before.name !== after.name) changed.push(`${before.name} → ${after.name}`);
    if (before.shelf !== after.shelf) changed.push(t('Ячейка {before} → {after}', { before: before.shelf || '—', after: after.shelf || '—' }));
    if (before.minimum !== after.minimum) {
        changed.push(t('Минимум {before} → {after}', {
            before: formatQuantity(before.minimum), after: readableStock(after.minimum, after.unit)
        }));
    }
    return changed.join('\n');
}

function renderHistory(entries, cursor) {
    historyEntries = entries;
    nextCursor = cursor;
    const rows = entries.map(entry => {
        const row = byId('history-template').content.firstElementChild.cloneNode(true);
        if (entry.direction) {
            const incoming = entry.direction === 'in';
            fill(row, 'name', entry.name);
            fill(row, 'kind', `${t(incoming ? 'Приход' : 'Расход')} · ${entry.sku}`);
            fill(row, 'note', entry.note).hidden = !entry.note;
            fill(row, 'amount', `${incoming ? '+' : '−'}${readableStock(entry.amount, entry.unit)}`)
                .classList.add(incoming ? 'change-in' : 'change-out');
            fill(row, 'balance', t('Остаток {amount}', { amount: readableStock(entry.stockAfter, entry.unit) }));
        } else {
            fill(row, 'name', entry.after?.name || products.get(entry.sku)?.name || entry.sku);
            fill(row, 'kind', entry.sku);
            fill(row, 'amount', t(entry.after ? (entry.before ? 'Карточка изменена' : 'Товар добавлен') : 'Фото добавлено'));
            if (entry.after) fill(row, 'note', describeEdit(entry));
        }
        const date = entry.createdAt.toDate();
        fill(row, 'date', dateFormat.format(date)).dateTime = date.toISOString();
        fill(row, 'actor', entry.actor);
        return row;
    });
    byId('history-rows').replaceChildren(...rows);
    showMessage('history-empty', rows.length ? '' : 'Операций пока нет.');
    byId('history-pages').hidden = !nextCursor && cursors.length === 1;
    byId('history-prev').disabled = cursors.length === 1;
    byId('history-next').disabled = !nextCursor;
}

function watchHistory() {
    stopWatchingHistory?.();
    historyEntries = [];
    byId('history-rows').replaceChildren();
    byId('history-pages').hidden = true;
    showMessage('history-empty', 'Загружаем журнал…');
    stopWatchingHistory = store.watchHistory(byId('history-kind').value, pageSize, cursors.at(-1), renderHistory,
        error => showMessage('history-empty', errorText(error)));
}

function stopWatchingStock() {
    stopWatchingItems?.();
    stopWatchingHistory?.();
    stopWatchingReceipts?.();
    stopWatchingItems = undefined;
    stopWatchingHistory = undefined;
    stopWatchingReceipts = undefined;
    receipts = [];
    receiptsMessage = 'Загружаем поступления…';
    for (const dialog of [itemDialog, moveDialog]) dialog.close();
    labelCapture.clear();
    thumbnails.clear();
    products.clear();
    itemsLoaded = false;
    photos.reset();
    labelSelection.clear();
    invalidateReport();
    byId('item-rows').replaceChildren();
    byId('history-rows').replaceChildren();
    byId('home-receipts').replaceChildren();
    byId('home-stock').replaceChildren();
}

function setGate(message, canSignIn = false) {
    stopWatchingStock();
    workspace.hidden = true;
    byId('gate').hidden = false;
    byId('sign-in').hidden = !canSignIn;
    showMessage('gate-status', message);
}

function openWorkspace() {
    if (!workspace.hidden) return;
    byId('gate').hidden = true;
    workspace.hidden = false;
    byId('add-item').disabled = true;
    byId('take-photo').disabled = true;
    showMessage('workspace-error', '');
    showMessage('workspace-status', '');
    for (const [name, value] of Object.entries(defaultPeriods())) reportForm.elements[name].value = value;
    applyLayout();
    renderItems();
    stopWatchingItems = store.watchItems(items => {
        products = new Map(items.map(item => [item.id, item]));
        itemsLoaded = true;
        byId('add-item').disabled = false;
        byId('take-photo').disabled = false;
        renderItems();
        if (view === 'home') renderDashboard();
        if (view === 'scan') photos.renderSearch();
        const selected = moveDialog.open && products.get(move?.sku);
        if (selected) updateMovementStock(selected);
    }, error => setGate(errorText(error)));
}

function applyLayout() {
    workspace.classList.toggle('phone-intake', phoneLayout.matches);
    switchView(phoneLayout.matches ? 'scan' : 'home');
}

phoneLayout.addEventListener('change', () => {
    if (!workspace.hidden) applyLayout();
});

function switchView(next) {
    view = next;
    workspace.dataset.screen = next;
    for (const button of document.querySelectorAll('[data-view]')) {
        const current = button.dataset.view === next;
        button.setAttribute('aria-pressed', String(current));
        byId(button.dataset.view).hidden = !current;
    }
    if (next === 'history') {
        cursors = [null];
        watchHistory();
    } else {
        stopWatchingHistory?.();
        stopWatchingHistory = undefined;
    }
    if (next === 'scan') photos.renderSearch();
    if (next === 'report') byId('print-stock').disabled = products.size === 0;
    if (next === 'items') renderItems();
    if (next === 'home') {
        renderDashboard();
        if (!stopWatchingReceipts) stopWatchingReceipts = store.watchReceipts(entries => {
            receipts = entries;
            receiptsMessage = 'Поступлений пока нет.';
            if (view === 'home') renderDashboard();
        }, error => {
            receiptsMessage = errorText(error);
            if (view === 'home') renderDashboard();
        });
    } else {
        stopWatchingReceipts?.();
        stopWatchingReceipts = undefined;
    }
}

function handleUser(user) {
    const userSession = ++session;
    stopWatchingMember?.();
    byId('account').hidden = !user;
    byId('account').open = false;
    const profileName = user?.displayName || user?.email?.split('@')[0] || '';
    const pieces = profileName.match(/[\p{L}\p{N}]+/gu) || [];
    byId('account-initials').textContent = pieces.slice(0, 2).map(piece => [...piece][0].toLocaleUpperCase(locale())).join('') || '–';
    byId('account-name').textContent = profileName;
    byId('account-email').textContent = user?.email || '';
    if (!user) {
        setGate('Войдите с Google-аккаунтом, которому открыт доступ к складу.', true);
        return;
    }

    setGate('Проверяем доступ…');
    stopWatchingMember = store.watchMember(user, active => {
        if (userSession !== session) return;
        if (active) openWorkspace();
        else setGate('Для этого аккаунта доступ закрыт. Обратитесь к администратору склада.');
    }, error => {
        if (userSession === session) setGate(errorText(error));
    });
}

function openItem(item, capture) {
    editingSku = item?.id;
    editRevision = item?.lastEdit || '';
    editId = crypto.randomUUID();
    itemForm.reset();
    itemForm.elements.name.value = item?.name || '';
    itemForm.elements.sku.value = item?.id || '';
    itemForm.elements.unit.value = item?.unit || '';
    itemForm.elements.shelf.value = item?.shelf || '';
    itemForm.elements.minimum.value = item ? String(item.minimum / 1000).replace('.', ',') : '';
    itemForm.elements.sku.readOnly = Boolean(item);
    itemForm.elements.unit.readOnly = Boolean(item);
    itemForm.elements.name.autofocus = !capture;
    byId('take-label-photo').autofocus = Boolean(capture);
    byId('item-title').textContent = t(item ? 'Редактировать товар' : 'Новый товар');
    itemForm.querySelector('[type="submit"]').textContent = t(capture ? 'Сохранить товар и фото' : 'Сохранить товар');
    byId('manage-item-photos').hidden = !item;
    showMessage('item-error', '');
    labelCapture.start(capture);
    itemDialog.showModal();
}

function openMovement(item, direction) {
    move = { sku: item.id, direction: direction || 'in', id: crypto.randomUUID() };
    moveForm.reset();
    byId('move-direction-field').hidden = Boolean(direction);
    byId('move-direction').value = move.direction;
    byId('move-direction').autofocus = !direction;
    moveForm.elements.amount.autofocus = Boolean(direction);
    byId('move-title').textContent = t(!direction ? 'Движение товара' : direction === 'in' ? 'Приход' : 'Расход');
    updateMovementSubmit();
    byId('move-item').textContent = `${item.name} · ${item.id}`;
    updateMovementStock(item);
    showMessage('move-error', '');
    moveDialog.showModal();
}

function updateMovementSubmit() {
    byId('move-submit').textContent = t(move.direction === 'in' ? 'Записать приход' : 'Записать расход');
}

function updateMovementStock(item) {
    byId('move-stock').textContent = t('Остаток {amount}', { amount: readableStock(item.stock, item.unit) });
    byId('move-direction').options[1].disabled = item.stock === 0;
}

function invalidateReport() {
    reportGeneration += 1;
    reportEntries = undefined;
    byId('report-output').replaceChildren();
    byId('print-report').disabled = true;
    showMessage('report-status', '');
}

async function loadReport() {
    invalidateReport();
    const generation = reportGeneration;
    const fields = reportForm.elements;
    try {
        const first = reportPeriod(fields.from1.value, fields.to1.value);
        const second = reportPeriod(fields.from2.value, fields.to2.value);
        showMessage('report-status', 'Собираем сводку…');
        const entries = await Promise.all([store.reportMovements(first), store.reportMovements(second)]);
        if (generation !== reportGeneration) return;
        reportEntries = entries;
        renderReport();
    } catch (error) {
        if (generation === reportGeneration) showMessage('report-status', errorText(error));
    }
}

function renderReport() {
    if (!reportEntries) return;
    const rows = compareMovements(reportEntries[0], reportEntries[1], products);
    if (!rows.length) {
        showMessage('report-status', 'За выбранные периоды операций нет.');
        return;
    }
    const fields = reportForm.elements;
    const first = reportPeriod(fields.from1.value, fields.to1.value);
    const second = reportPeriod(fields.from2.value, fields.to2.value);
    const report = document.createElement('div');
    report.className = 'report-scroll';
    report.append(makeTable(reportColumns, rows, `${t('Период 1')} · ${first.label}    |    ${t('Период 2')} · ${second.label}`));
    byId('report-output').replaceChildren(report);
    byId('print-report').disabled = false;
    showMessage('report-status', '');
}

async function submitForm(form, errorId, save, confirmation, afterSave) {
    const dialog = form.closest('dialog');
    if (form.inert || workspace.hidden) return;
    form.inert = true;
    form.setAttribute('aria-busy', 'true');
    form.querySelector('[type="submit"]').disabled = true;
    showMessage(errorId, '');
    const startSession = session;
    try {
        const result = await save();
        if (startSession === session && !workspace.hidden) {
            showMessage('workspace-status', confirmation);
            dialog.close();
            afterSave?.(result);
        }
    } catch (error) {
        if (startSession === session && dialog.open) showMessage(errorId, errorText(error));
    } finally {
        form.inert = false;
        form.removeAttribute('aria-busy');
        form.querySelector('[type="submit"]').disabled = false;
    }
}

byId('item-search').addEventListener('input', renderItems);
byId('home-open-items').addEventListener('click', () => switchView('items'));
byId('low-only').addEventListener('change', renderItems);
byId('item-rows').addEventListener('change', event => {
    if (!event.target.matches('[data-label-select]')) return;
    const sku = event.target.closest('[data-sku]').dataset.sku;
    if (event.target.checked) labelSelection.add(sku);
    else labelSelection.delete(sku);
    updatePrintButton();
});
byId('print-labels').addEventListener('click', () => {
    const selected = [...labelSelection].map(sku => products.get(sku)).filter(Boolean);
    if (selected.length) printLabels(selected);
});
byId('print-stock').addEventListener('click', () => {
    const all = sortedProducts();
    if (!all.length) return;
    const rows = all.map(item => [item.name, item.id, item.shelf || '—',
        readableStock(item.stock, item.unit), readableStock(item.minimum, item.unit)]);
    const stamp = dateFormat.format(new Date());
    printDocument('Остатки склада', makeTable(['Товар', 'Артикул', 'Ячейка', 'Остаток', 'Минимум'], rows, stamp));
});
byId('print-report').addEventListener('click', () => {
    const table = byId('report-output').querySelector('table');
    if (table) printDocument('Сводка движения товаров', table.cloneNode(true));
});
reportForm.addEventListener('submit', event => {
    event.preventDefault();
    loadReport();
});
reportForm.addEventListener('input', invalidateReport);
for (const tab of document.querySelectorAll('[data-view]')) {
    tab.addEventListener('click', () => {
        if (view !== tab.dataset.view) switchView(tab.dataset.view);
    });
}
byId('history-prev').addEventListener('click', () => {
    cursors.pop();
    watchHistory();
});
byId('history-next').addEventListener('click', () => {
    if (!nextCursor) return;
    cursors.push(nextCursor);
    watchHistory();
});
byId('history-kind').addEventListener('change', () => { cursors = [null]; watchHistory(); });
byId('add-item').addEventListener('click', () => openItem());
byId('manage-item-photos').addEventListener('click', () => {
    const item = products.get(editingSku);
    if (item) photos.openPhotos(item);
});
byId('item-rows').addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const item = products.get(button.closest('[data-sku]').dataset.sku);
    if (!item) return;
    if (button.dataset.action === 'edit') openItem(item);
    else openMovement(item, button.dataset.action);
});
for (const dialog of [itemDialog, moveDialog]) {
    dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('cancel', event => {
        if (dialog.querySelector('form').inert) event.preventDefault();
    });
}
itemDialog.addEventListener('close', () => {
    if (!itemDialog.open) labelCapture.clear();
});
itemForm.addEventListener('submit', event => {
    event.preventDefault();
    if (labelCapture.preparing()) return;
    const references = labelCapture.references();
    submitForm(itemForm, 'item-error', async () => {
        const fields = itemForm.elements;
        const name = fields.name.value.trim();
        const sku = fields.sku.value.trim().toUpperCase();
        const unit = fields.unit.value.trim();
        if (!name || !unit) throw new Error('Введите название и единицу измерения.');
        const minimum = parseQuantity(fields.minimum.value.trim() || '0', { allowZero: true });
        const shelf = fields.shelf.value.trim();
        await store.saveItem({ id: editId, sku, name, unit, minimum, shelf }, Boolean(editingSku), editRevision, references);
        return { id: sku, name, unit, stock: 0 };
    }, editingSku ? 'Изменения сохранены.' : 'Товар добавлен.', references.length ? item => {
        photos.clearScan();
        openMovement(item);
    } : undefined);
});
byId('move-direction').addEventListener('change', event => {
    move.direction = event.target.value;
    updateMovementSubmit();
});
moveForm.addEventListener('submit', event => {
    event.preventDefault();
    const fromPhoto = !byId('move-direction-field').hidden;
    submitForm(moveForm, 'move-error', () => {
        const amount = parseQuantity(moveForm.elements.amount.value);
        return store.move({ ...move, amount, note: moveForm.elements.note.value.trim() });
    }, move.direction === 'in' ? 'Приход записан.' : 'Расход записан.', fromPhoto ? photos.clearScan : undefined);
});

byId('sign-in').addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    showMessage('gate-status', 'Ожидаем вход через Google…');
    try {
        await store.signIn();
    } catch (error) {
        showMessage('gate-status', error.code === 'auth/popup-closed-by-user'
            ? 'Войдите с Google-аккаунтом, которому открыт доступ.' : errorText(error));
    } finally {
        button.disabled = false;
    }
});
byId('sign-out').addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
        await store.signOut();
    } catch (error) {
        showMessage(workspace.hidden ? 'gate-status' : 'workspace-error', errorText(error));
    } finally {
        button.disabled = false;
    }
});

function updateLocaleFormats() {
    collator = new Intl.Collator(locale(), { numeric: true, sensitivity: 'base' });
    dateFormat = new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Prague' });
}

setupLanguage(byId('language'), () => {
    updateLocaleFormats();
    for (const [id, message] of texts) showMessage(id, message);
    if (workspace.hidden) return;
    if (view === 'items') renderItems();
    if (view === 'home') renderDashboard();
    if (view === 'scan') photos.renderSearch();
    if (view === 'history' && historyEntries.length) renderHistory(historyEntries, nextCursor);
    if (view === 'report') renderReport();
});
updateLocaleFormats();

if (firebaseConfig) {
    try {
        const { connectWarehouse } = await import('./firebase-store.js?v=4');
        store = await connectWarehouse(firebaseConfig);
        store.watchUser(handleUser);
    } catch {
        setGate('Склад недоступен. Проверьте интернет и обновите страницу.');
    }
} else {
    setGate('Подключение базы склада ещё не настроено.');
}
