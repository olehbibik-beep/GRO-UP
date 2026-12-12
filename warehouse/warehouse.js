import { firebaseConfig } from './firebase-config.js';
import { formatQuantity, needsStock, parseQuantity } from './stock.js';

const byId = id => document.getElementById(id);
const workspace = byId('workspace');
const itemForm = byId('item-form');
const moveForm = byId('move-form');
const itemDialog = byId('item-dialog');
const moveDialog = byId('move-dialog');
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
const dateFormat = new Intl.DateTimeFormat('ru', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Prague'
});
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

let store;
let session = 0;
let products = new Map();
let itemsLoaded = false;
let editingSku;
let move;
let stopWatchingMember;
let stopWatchingItems;
let stopWatchingHistory;
let cursors = [null];
let nextCursor;
let view = 'items';

function showMessage(id, message) {
    const element = byId(id);
    element.textContent = message;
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

function renderItems() {
    const all = [...products.values()].sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.id, b.id));
    const search = byId('item-search').value.trim().toLocaleLowerCase();
    const lowOnly = byId('low-only').checked;
    const visible = all.filter(item => (!lowOnly || needsStock(item))
        && (item.name.toLocaleLowerCase().includes(search) || item.id.toLowerCase().includes(search)));
    byId('item-count').textContent = itemsLoaded ? all.length : '—';
    byId('stock-count').textContent = itemsLoaded ? all.filter(item => item.stock > 0).length : '—';
    byId('low-count').textContent = itemsLoaded ? all.filter(needsStock).length : '—';

    const rows = visible.map(item => {
        const row = byId('item-template').content.firstElementChild.cloneNode(true);
        row.dataset.sku = item.id;
        fill(row, 'name', item.name);
        fill(row, 'sku', item.id);
        fill(row, 'minimum', item.minimum ? `Мин. ${readableStock(item.minimum, item.unit)}` : '');
        fill(row, 'stock', readableStock(item.stock, item.unit)).classList.toggle('stock-low', needsStock(item));
        row.querySelector('[data-action="out"]').disabled = item.stock === 0;
        const edit = row.querySelector('[data-action="edit"]');
        edit.setAttribute('aria-label', `Редактировать ${item.name}`);
        edit.title = 'Редактировать товар';
        return row;
    });

    byId('item-rows').replaceChildren(...rows);
    let empty = 'Загружаем товары…';
    if (itemsLoaded) empty = all.length ? 'Товары не найдены.' : 'Список пуст. Добавьте первый товар.';
    showMessage('items-empty', rows.length ? '' : empty);
}

function renderHistory(entries, cursor) {
    nextCursor = cursor;
    const rows = entries.map(entry => {
        const row = byId('history-template').content.firstElementChild.cloneNode(true);
        const incoming = entry.direction === 'in';
        fill(row, 'name', entry.name);
        fill(row, 'kind', `${incoming ? 'Приход' : 'Расход'} · ${entry.sku}`);
        fill(row, 'note', entry.note).hidden = !entry.note;
        fill(row, 'amount', `${incoming ? '+' : '−'}${readableStock(entry.amount, entry.unit)}`)
            .classList.add(incoming ? 'change-in' : 'change-out');
        fill(row, 'balance', `Остаток ${readableStock(entry.stockAfter, entry.unit)}`);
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
    byId('history-rows').replaceChildren();
    byId('history-pages').hidden = true;
    showMessage('history-empty', 'Загружаем журнал…');
    stopWatchingHistory = store.watchHistory(pageSize, cursors.at(-1), renderHistory,
        error => showMessage('history-empty', errorText(error)));
}

function stopWatchingStock() {
    stopWatchingItems?.();
    stopWatchingHistory?.();
    stopWatchingItems = undefined;
    stopWatchingHistory = undefined;
    for (const dialog of [itemDialog, moveDialog]) dialog.close();
    products.clear();
    itemsLoaded = false;
    byId('item-rows').replaceChildren();
    byId('history-rows').replaceChildren();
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
    showMessage('workspace-error', '');
    showMessage('workspace-status', '');
    switchView('items');
    renderItems();
    stopWatchingItems = store.watchItems(items => {
        products = new Map(items.map(item => [item.id, item]));
        itemsLoaded = true;
        byId('add-item').disabled = false;
        renderItems();
        const selected = moveDialog.open && products.get(move?.sku);
        if (selected) byId('move-stock').textContent = `Остаток ${readableStock(selected.stock, selected.unit)}`;
    }, error => setGate(errorText(error)));
}

function switchView(next) {
    view = next;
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
}

function handleUser(user) {
    const userSession = ++session;
    stopWatchingMember?.();
    byId('account').hidden = !user;
    byId('account-name').textContent = user?.email || '';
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

function openItem(item) {
    editingSku = item?.id;
    itemForm.reset();
    itemForm.elements.name.value = item?.name || '';
    itemForm.elements.sku.value = item?.id || '';
    itemForm.elements.unit.value = item?.unit || '';
    itemForm.elements.minimum.value = item ? String(item.minimum / 1000).replace('.', ',') : '';
    itemForm.elements.sku.readOnly = Boolean(item);
    itemForm.elements.unit.readOnly = Boolean(item);
    byId('item-title').textContent = item ? 'Редактировать товар' : 'Новый товар';
    showMessage('item-error', '');
    itemDialog.showModal();
}

function openMovement(item, direction) {
    move = { sku: item.id, direction, id: crypto.randomUUID() };
    const incoming = direction === 'in';
    moveForm.reset();
    byId('move-title').textContent = incoming ? 'Приход' : 'Расход';
    byId('move-submit').textContent = incoming ? 'Записать приход' : 'Записать расход';
    byId('move-item').textContent = `${item.name} · ${item.id}`;
    byId('move-stock').textContent = `Остаток ${readableStock(item.stock, item.unit)}`;
    showMessage('move-error', '');
    moveDialog.showModal();
}

async function submitForm(form, errorId, save, confirmation) {
    const dialog = form.closest('dialog');
    if (form.inert || workspace.hidden) return;
    form.inert = true;
    form.setAttribute('aria-busy', 'true');
    form.querySelector('[type="submit"]').disabled = true;
    showMessage(errorId, '');
    const startSession = session;
    try {
        await save();
        if (startSession === session && !workspace.hidden) {
            showMessage('workspace-status', confirmation);
            dialog.close();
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
byId('low-only').addEventListener('change', renderItems);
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
byId('add-item').addEventListener('click', () => openItem());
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
itemForm.addEventListener('submit', event => {
    event.preventDefault();
    submitForm(itemForm, 'item-error', () => {
        const fields = itemForm.elements;
        const name = fields.name.value.trim();
        const sku = fields.sku.value.trim().toUpperCase();
        const unit = fields.unit.value.trim();
        if (!name || !unit) throw new Error('Введите название и единицу измерения.');
        const minimum = parseQuantity(fields.minimum.value.trim() || '0', { allowZero: true });
        return store.saveItem({ sku, name, unit, minimum }, Boolean(editingSku));
    }, editingSku ? 'Изменения сохранены.' : 'Товар добавлен.');
});
moveForm.addEventListener('submit', event => {
    event.preventDefault();
    submitForm(moveForm, 'move-error', () => {
        const amount = parseQuantity(moveForm.elements.amount.value);
        return store.move({ ...move, amount, note: moveForm.elements.note.value.trim() });
    }, move.direction === 'in' ? 'Приход записан.' : 'Расход записан.');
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

if (firebaseConfig) {
    try {
        const { connectWarehouse } = await import('./firebase-store.js');
        store = await connectWarehouse(firebaseConfig);
        store.watchUser(handleUser);
    } catch {
        setGate('Склад недоступен. Проверьте интернет и обновите страницу.');
    }
} else {
    setGate('Подключение базы склада ещё не настроено.');
}
