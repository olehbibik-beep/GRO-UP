import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import { getFirestore, collection, onSnapshot, doc, getDoc } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js";
import { getDiscussionFormat, getSchoolTaskTitle, getSchoolTaskType, localDateKey } from './school-tasks.js?v=1';

const dict = {
    ru: {
        back_to_school: 'Школа', school_stats: 'Статистика школы',
        history_help: 'Нажмите на имя, чтобы увидеть даты и типы заданий.',
        loading: 'Загрузка…', load_error: 'Не удалось загрузить статистику.',
        no_students: 'Ученики не найдены.', empty_history: 'Заданий пока нет.',
        student_label: 'Ученик', last_perf: 'Последнее задание', th_total: 'Всего',
        cat_short_reading: 'Чтение', cat_short_conv: 'Разговор', cat_short_int: 'Интерес',
        cat_short_disc: 'Ученики', cat_short_bel: 'Взгляды', cat_short_talk: 'Речь',
        cat_short_discussion: 'Обсуждение', filter_all: 'Все', filter_brothers: 'Братья', filter_sisters: 'Сёстры',
        planned: 'Запланировано', unknown_name: 'Имя неизвестно', unknown_type: 'Задание'
    },
    cs: {
        back_to_school: 'Škola', school_stats: 'Statistika školy',
        history_help: 'Kliknutím na jméno zobrazíte termíny a typy úkolů.',
        loading: 'Načítání…', load_error: 'Statistiku se nepodařilo načíst.',
        no_students: 'Nebyli nalezeni žádní studenti.', empty_history: 'Zatím žádné úkoly.',
        student_label: 'Student', last_perf: 'Poslední úkol', th_total: 'Celkem',
        cat_short_reading: 'Čtení', cat_short_conv: 'Rozhovor', cat_short_int: 'Zájem',
        cat_short_disc: 'Učedníci', cat_short_bel: 'Víra', cat_short_talk: 'Proslov',
        cat_short_discussion: 'Rozbor', filter_all: 'Všichni', filter_brothers: 'Bratři', filter_sisters: 'Sestry',
        planned: 'Naplánováno', unknown_name: 'Neznámé jméno', unknown_type: 'Úkol'
    }
};

const lang = localStorage.getItem('app_lang') === 'cs' ? 'cs' : 'ru';
const locale = lang === 'cs' ? 'cs-CZ' : 'ru-RU';
const dateFormat = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const t = key => dict[lang][key];
document.documentElement.lang = lang;
document.querySelectorAll('[data-lang]').forEach(el => { el.textContent = t(el.dataset.lang); });

const firebaseConfig = {
    apiKey: "AIzaSyCwflIUs2AnBRIIxrssVpbpykHwG2436q0",
    authDomain: "gro-uping.firebaseapp.com",
    projectId: "gro-uping",
    storageBucket: "gro-uping.firebasestorage.app",
    messagingSenderId: "819938349545",
    appId: "1:819938349545:web:a00c3bef66d99f5b6cfb78"
};

const db = getFirestore(initializeApp(firebaseConfig));
const currentUserId = localStorage.getItem('userId');
const list = document.getElementById('stats-list');
const filterButtons = document.getElementById('filter-buttons');
const categoryKeys = ['reading', 'conv', 'int', 'disc', 'bel', 'talk', 'discussion'];
const desktopTable = window.matchMedia('(min-width: 1024px)');
const columnCount = () => desktopTable.matches ? categoryKeys.length + 3 : 3;
const expandedStudents = new Set();
let users;
let tasks;
let visibleStudents = [];
let gender = 'all';
let loadFailed = false;

function syncColumnSpans() {
    list.querySelectorAll('[data-stats-span]').forEach(cell => { cell.colSpan = columnCount(); });
}
desktopTable.addEventListener('change', syncColumnSpans);
syncColumnSpans();

function showMessage(key) {
    list.innerHTML = `<tr><td colspan="${columnCount()}" data-stats-span class="p-6 text-center text-slate-600">${t(key)}</td></tr>`;
}

function showLoadError(error) {
    console.error(error);
    loadFailed = true;
    showMessage('load_error');
}

if (!currentUserId) {
    window.location.href = 'login.html';
} else {
    getDoc(doc(db, 'users', currentUserId)).then(user => {
        if (!user.exists()) {
            window.location.href = 'login.html';
            return;
        }
        const roles = user.data().roles || [];
        const canView = ['Владелец', 'Админ', 'Ответственный за школу'].some(role => roles.includes(role));
        if (!canView) {
            window.location.href = 'index.html';
            return;
        }

        onSnapshot(collection(db, 'users'), snapshot => {
            users = new Map(snapshot.docs.map(profile => [profile.id, profile.data()]));
            renderStats();
        }, showLoadError);
        onSnapshot(collection(db, 'personal_tasks'), snapshot => {
            tasks = snapshot.docs.map(task => task.data());
            renderStats();
        }, showLoadError);
    }).catch(showLoadError);
}

filterButtons.addEventListener('click', event => {
    const button = event.target.closest('[data-gender]');
    if (!button) return;
    gender = button.dataset.gender;
    filterButtons.querySelectorAll('[data-gender]').forEach(item => {
        item.setAttribute('aria-pressed', String(item === button));
    });
    renderStats();
});

list.addEventListener('click', event => {
    const button = event.target.closest('[data-history-index]');
    if (!button) return;
    const student = visibleStudents[Number(button.dataset.historyIndex)];
    const expanded = button.getAttribute('aria-expanded') === 'true';
    if (expanded) expandedStudents.delete(student.id);
    else expandedStudents.add(student.id);
    button.setAttribute('aria-expanded', String(!expanded));
    const row = document.getElementById(button.getAttribute('aria-controls'));
    row.firstElementChild.innerHTML = expanded ? '' : renderHistory(student.history, localDateKey(new Date()));
    row.hidden = expanded;
});

const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = value => String(value).replace(/[&<>"']/g, character => htmlEntities[character]);

function buildStudents() {
    const students = new Map();
    for (const [id, user] of users) {
        if (user.status === 'active' && user.roles?.includes('Участник школы')) {
            students.set(id, { id, name: user.name || t('unknown_name'), gender: user.gender, history: [] });
        }
    }
    for (const task of tasks) {
        if (!task.userId || typeof task.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(task.date)) continue;
        if (Number.isNaN(Date.parse(`${task.date}T00:00:00Z`))) continue;
        if (!students.has(task.userId)) {
            const user = users.get(task.userId);
            students.set(task.userId, {
                id: task.userId,
                name: user?.name || task.userName || t('unknown_name'),
                gender: user?.gender,
                history: []
            });
        }
        students.get(task.userId).history.push(task);
    }
    return [...students.values()]
        .filter(student => gender === 'all' || student.gender === gender)
        .sort((a, b) => a.name.localeCompare(b.name, locale));
}

function dateLabel(date) {
    return dateFormat.format(new Date(`${date}T00:00:00Z`));
}

function renderHistory(history, today) {
    if (!history.length) return `<p class="py-2 text-sm text-slate-600">${t('empty_history')}</p>`;
    return `<ul class="divide-y divide-slate-200">${history.map(task => {
        const title = getSchoolTaskTitle(task.category || task.title, lang) || t('unknown_type');
        const type = getSchoolTaskType(task.category || task.title);
        return `<li class="grid gap-1 py-2.5 text-sm sm:grid-cols-[9rem_1fr_auto] sm:items-start sm:gap-3">
            <time class="whitespace-nowrap font-semibold text-slate-600" datetime="${task.date}">${dateLabel(task.date)}</time>
            <span class="text-slate-800">${escapeHtml(title)}${type?.key === 'discussion' ? ` <span class="text-xs text-slate-600">${getDiscussionFormat(lang)}</span>` : ''}</span>
            ${task.date > today ? `<span class="justify-self-start rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs text-amber-900">${t('planned')}</span>` : ''}
        </li>`;
    }).join('')}</ul>`;
}

function renderStats() {
    if (!users || !tasks || loadFailed) return;

    visibleStudents = buildStudents();
    if (!visibleStudents.length) {
        showMessage('no_students');
        return;
    }

    const today = localDateKey(new Date());
    list.innerHTML = visibleStudents.map((student, index) => {
        const history = student.history.sort((a, b) => b.date.localeCompare(a.date));
        const lastDate = history.find(task => task.date <= today)?.date;
        const counts = {};
        for (const task of history) {
            const category = getSchoolTaskType(task.category || task.title)?.key;
            if (category) counts[category] = (counts[category] || 0) + 1;
        }
        const expanded = expandedStudents.has(student.id);
        return `
            <tr class="align-middle hover:bg-slate-50">
                <th scope="row" class="px-3 py-2 sm:px-4">
                    <button type="button" class="history-toggle inline-flex min-h-10 items-center gap-1.5 rounded px-1 text-left font-semibold text-slate-800 hover:text-amber-800 focus-visible:outline-amber-700"
                        data-history-index="${index}" aria-controls="history-${index}" aria-expanded="${expanded}">
                        <span>${escapeHtml(student.name)}</span>
                        <svg aria-hidden="true" class="h-4 w-4 shrink-0 text-slate-500" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.75"><path d="m5 8 5 5 5-5" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </button>
                </th>
                <td class="whitespace-nowrap px-2 py-3 text-xs font-medium text-slate-600 sm:text-sm">${lastDate ? `<time datetime="${lastDate}">${dateLabel(lastDate)}</time>` : '—'}</td>
                <td class="px-3 py-3 text-center font-bold tabular-nums">${history.length}</td>
                ${categoryKeys.map(key => `<td class="hidden px-2 py-3 text-center tabular-nums text-slate-600 lg:table-cell">${counts[key] || '—'}</td>`).join('')}
            </tr>
            <tr id="history-${index}" ${expanded ? '' : 'hidden'}>
                <td colspan="${columnCount()}" data-stats-span class="bg-slate-50 px-4 py-1 sm:px-6">${expanded ? renderHistory(history, today) : ''}</td>
            </tr>`;
    }).join('');
}
