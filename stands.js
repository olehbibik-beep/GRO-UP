import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import { getFirestore, collection, onSnapshot, doc, getDoc, query, where, runTransaction } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js";

const dict = {
    ru: {
        stands_title: 'Стенды', btn_back: 'На главную', locations: 'Место', dates: 'Дата',
        earlier_dates: 'Предыдущие даты', later_dates: 'Следующие даты',
        time_label: 'Время', pub_1: 'Место 1', pub_2: 'Место 2', btn_signup: 'Записаться',
        slot_yours: 'Моя запись', slot_taken_label: 'Занято', cancel_booking: 'Отменить',
        loading: 'Загрузка расписания…', access_denied: 'У вас нет доступа к расписанию стендов.',
        confirm_cancel: 'Отменить эту запись?', booked: 'Вы записались.', cancelled: 'Запись отменена.',
        slot_taken: 'Это место уже занято. Выберите другое.', slot_blocked: 'Запись на это время закрыта.',
        booking_changed: 'Запись уже изменилась. Проверьте расписание.',
        load_error: 'Расписание не загрузилось. Проверьте подключение и обновите страницу.',
        booking_error: 'Не удалось изменить запись. Проверьте подключение и попробуйте ещё раз.',
        not_serving: 'Запись закрыта'
    },
    cs: {
        stands_title: 'Stojany', btn_back: 'Na hlavní stránku', locations: 'Místo', dates: 'Datum',
        earlier_dates: 'Předchozí termíny', later_dates: 'Další termíny',
        time_label: 'Čas', pub_1: 'Místo 1', pub_2: 'Místo 2', btn_signup: 'Zapsat se',
        slot_yours: 'Můj zápis', slot_taken_label: 'Obsazeno', cancel_booking: 'Zrušit',
        loading: 'Načítání rozvrhu…', access_denied: 'Nemáte přístup k rozvrhu stojanů.',
        confirm_cancel: 'Zrušit tento zápis?', booked: 'Zapsáno.', cancelled: 'Zápis byl zrušen.',
        slot_taken: 'Toto místo je už obsazené. Vyberte jiné.', slot_blocked: 'Na tento čas se už nelze zapsat.',
        booking_changed: 'Zápis se mezitím změnil. Zkontrolujte rozvrh.',
        load_error: 'Rozvrh se nepodařilo načíst. Zkontrolujte připojení a obnovte stránku.',
        booking_error: 'Zápis se nepodařilo změnit. Zkontrolujte připojení a zkuste to znovu.',
        not_serving: 'Zápis je uzavřen'
    }
};

const lang = localStorage.getItem('app_lang') === 'cs' ? 'cs' : 'ru';
const locale = lang === 'cs' ? 'cs-CZ' : 'ru-RU';
const t = key => dict[lang][key];
const fullDate = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' });
const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' });
document.documentElement.lang = lang;
document.querySelectorAll('[data-lang]').forEach(el => { el.textContent = t(el.dataset.lang); });
document.querySelectorAll('[data-aria-lang]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.ariaLang)); });

const firebaseConfig = {
    apiKey: "AIzaSyCwflIUs2AnBRIIxrssVpbpykHwG2436q0",
    authDomain: "gro-uping.firebaseapp.com",
    projectId: "gro-uping",
    storageBucket: "gro-uping.firebasestorage.app",
    messagingSenderId: "819938349545",
    appId: "1:819938349545:web:a00c3bef66d99f5b6cfb78"
};

const db = getFirestore(initializeApp(firebaseConfig));
const userId = localStorage.getItem('userId');
const locations = document.getElementById('stand-locations');
const dates = document.getElementById('dates-container');
const slots = document.getElementById('slots-container');
const status = document.getElementById('stand-status');
const TIME_SLOTS = [
    "06:00 - 07:00", "07:00 - 08:00", "08:00 - 09:00", "09:00 - 10:00",
    "10:00 - 11:00", "11:00 - 12:00", "12:00 - 13:00", "13:00 - 14:00",
    "14:00 - 15:00", "15:00 - 16:00", "16:00 - 17:00", "17:00 - 18:00",
    "18:00 - 19:00", "19:00 - 20:00"
];
let userName;
let selectedDate = '';
let selectedLocation = locations.querySelector('[aria-pressed="true"]').dataset.location;
let stopSlots;
let stopSettings;
let viewVersion = 0;

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => entities[character]);

function showToast(key) {
    const toast = document.createElement('div');
    toast.className = 'rounded-lg bg-slate-800 px-4 py-3 text-center text-sm font-semibold text-white shadow-lg';
    toast.textContent = t(key);
    document.getElementById('toast-container').appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
}

function initDates() {
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const buttons = [];
    for (let offset = 0; offset < 30; offset++) {
        const date = new Date(today);
        date.setDate(today.getDate() + offset);
        const key = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
        buttons.push(`<button type="button" data-date="${key}" aria-pressed="false" aria-label="${fullDate.format(date)}"
            class="stand-choice flex min-h-12 w-12 shrink-0 flex-col items-center justify-center rounded-lg leading-tight sm:w-14">
            <span class="text-sm font-bold">${date.getDate()}</span>
            <small class="text-[11px]">${weekday.format(date)}</small>
        </button>`);
    }
    dates.innerHTML = buttons.join('');
    selectDate(dates.firstElementChild);
}

function selectDate(button) {
    dates.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', 'true');
    selectedDate = button.dataset.date;
    document.getElementById('selected-date-display').textContent = button.getAttribute('aria-label');
    loadDay();
}

locations.addEventListener('click', event => {
    const button = event.target.closest('[data-location]');
    if (!button || !selectedDate || button.dataset.location === selectedLocation) return;
    locations.querySelector('[aria-pressed="true"]').setAttribute('aria-pressed', 'false');
    button.setAttribute('aria-pressed', 'true');
    selectedLocation = button.dataset.location;
    loadDay();
});
dates.addEventListener('click', event => {
    const button = event.target.closest('[data-date]');
    if (button && button.dataset.date !== selectedDate) selectDate(button);
});
document.querySelectorAll('[data-date-scroll]').forEach(button => {
    button.addEventListener('click', () => dates.scrollBy({
        left: Number(button.dataset.dateScroll) * Math.max(100, dates.clientWidth * .65), behavior: 'smooth'
    }));
});

function loadDay() {
    const version = ++viewVersion;
    stopSettings?.();
    stopSlots?.();
    slots.innerHTML = '';
    status.textContent = t('loading');
    let bookings;
    let blocked;
    let failed = false;

    function renderWhenReady() {
        if (version !== viewVersion || failed || !bookings || !blocked) return;
        status.textContent = '';
        renderDay(bookings, blocked);
    }

    function showError() {
        if (version !== viewVersion) return;
        failed = true;
        slots.innerHTML = '';
        status.textContent = t('load_error');
    }

    const locationKey = `${selectedDate}_${selectedLocation.replace(/\s+/g, '')}`;
    stopSettings = onSnapshot(doc(db, 'stand_settings', locationKey), snapshot => {
        const times = snapshot.data()?.blocked;
        blocked = new Set(Array.isArray(times) ? times : []);
        renderWhenReady();
    }, showError);
    const bookingsQuery = query(collection(db, 'stands'), where('date', '==', selectedDate), where('location', '==', selectedLocation));
    stopSlots = onSnapshot(bookingsQuery, snapshot => {
        bookings = new Map(snapshot.docs.map(entry => {
            const booking = entry.data();
            return [`${booking.time}:${booking.slot}`, { ...booking, id: entry.id }];
        }));
        renderWhenReady();
    }, showError);
}

function renderSlot(time, number, booking) {
    const base = 'stand-slot flex flex-col items-center justify-center rounded-lg px-1.5 py-2 text-center text-xs leading-tight sm:px-3 sm:text-sm';
    if (!booking) {
        return `<button type="button" data-time="${time}" data-slot="${number}" class="${base} stand-slot-free font-semibold">
            <span><span aria-hidden="true">+</span> ${t('btn_signup')}</span>
        </button>`;
    }

    const name = escapeHtml(booking.userName);
    if (booking.userId === userId) {
        return `<button type="button" data-time="${time}" data-slot="${number}" data-booking-id="${escapeHtml(booking.id)}" class="${base} stand-slot-own">
            <span class="font-semibold">${t('slot_yours')}</span>
            <span class="mt-0.5 text-[11px] text-sky-100">${t('cancel_booking')}</span>
        </button>`;
    }

    return `<div class="${base} stand-slot-taken">
        ${name ? `<span class="max-w-full break-words font-semibold">${name}</span>` : ''}
        <span class="text-[11px] ${name ? 'mt-0.5 text-slate-600' : 'font-semibold'}">${t('slot_taken_label')}</span>
    </div>`;
}

function renderDay(bookings, blocked) {
    slots.innerHTML = TIME_SLOTS.map(time => {
        const [start, end] = time.split(' - ');
        const entries = blocked.has(time)
            ? `<div class="stand-slot stand-slot-closed col-span-2 flex items-center justify-center rounded-lg px-3 text-center text-xs font-semibold sm:text-sm">${t('not_serving')}</div>`
            : [1, 2].map(number => renderSlot(time, number, bookings.get(`${time}:${number}`))).join('');
        return `<div class="stand-row">
            <div class="flex flex-col items-start justify-center px-0.5 text-xs tabular-nums sm:flex-row sm:items-center sm:justify-start sm:gap-1 sm:px-2 sm:text-sm">
                <time class="font-semibold">${start}</time><span class="hidden text-slate-500 sm:inline">–</span><time class="text-slate-600">${end}</time>
            </div>
            ${entries}
        </div>`;
    }).join('');
}

slots.addEventListener('click', async event => {
    const button = event.target.closest('button[data-slot]');
    if (!button || button.disabled) return;
    const { time, slot, bookingId } = button.dataset;
    if (bookingId && !confirm(t('confirm_cancel'))) return;

    button.disabled = true;
    try {
        const outcome = await changeBooking(time, Number(slot), bookingId);
        showToast(outcome);
    } catch (error) {
        console.error(error);
        showToast('booking_error');
    } finally {
        button.disabled = false;
    }
});

function changeBooking(time, slot, bookingId) {
    const date = selectedDate;
    const location = selectedLocation;
    const settingsId = `${date}_${location.replace(/\s+/g, '')}`;
    const slotId = bookingId || `${settingsId}_${time.replace(/\s/g, '')}_${slot}`;
    const slotRef = doc(db, 'stands', slotId);

    return runTransaction(db, async transaction => {
        const booking = await transaction.get(slotRef);
        if (bookingId) {
            if (booking.data()?.userId !== userId) return 'booking_changed';
            transaction.delete(slotRef);
            return 'cancelled';
        }
        if (booking.exists()) return 'slot_taken';
        const settings = await transaction.get(doc(db, 'stand_settings', settingsId));
        if (settings.data()?.blocked?.includes(time)) return 'slot_blocked';
        transaction.set(slotRef, { date, location, time, slot, userId, userName, createdAt: new Date().toISOString() });
        return 'booked';
    });
}

if (!userId) {
    window.location.href = 'login.html';
} else {
    getDoc(doc(db, 'users', userId)).then(snapshot => {
        if (!snapshot.exists()) return window.location.href = 'login.html';
        const user = snapshot.data();
        const allowedRoles = ['Служение со стендом', 'Ответственный за стенды', 'Владелец', 'Админ'];
        if (!allowedRoles.some(role => user.roles?.includes(role))) {
            status.textContent = t('access_denied');
            return;
        }
        userName = user.name;
        initDates();
    }).catch(() => { status.textContent = t('load_error'); });
}
