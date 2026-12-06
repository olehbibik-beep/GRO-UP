export function addCalendarDays(date, days) {
    const result = new Date(date);
    result.setUTCDate(result.getUTCDate() + days);
    return result;
}

export function localCalendarDay(date = new Date()) {
    return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
}

function mondayOf(date) {
    return addCalendarDays(date, 1 - (date.getUTCDay() || 7));
}

export function weekIdForDay(date) {
    const monday = mondayOf(date);
    const year = addCalendarDays(monday, 3).getUTCFullYear();
    const firstMonday = mondayOf(new Date(Date.UTC(year, 0, 4)));
    const number = 1 + Math.round((monday - firstMonday) / (7 * 86400000));
    return `${year}-W${String(number).padStart(2, '0')}`;
}

export function weekStart(weekId) {
    const match = /^(\d{4})-W(\d{2})$/.exec(weekId);
    if (!match) return null;
    const [, year, number] = match;
    const firstMonday = mondayOf(new Date(Date.UTC(Number(year), 0, 4)));
    const monday = addCalendarDays(firstMonday, (Number(number) - 1) * 7);
    return weekIdForDay(monday) === weekId ? monday : null;
}

export function offsetWeek(weekId, weeks) {
    const start = weekStart(weekId);
    return start ? weekIdForDay(addCalendarDays(start, weeks * 7)) : null;
}

export function formatWeek(weekId, locale) {
    const start = weekStart(weekId);
    if (!start) return '';
    const end = addCalendarDays(start, 6);
    const formatter = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    return formatter.formatRange?.(start, end) || `${formatter.format(start)} – ${formatter.format(end)}`;
}

export function parseScheduleId(id) {
    const match = /^(\d{4}-W\d{2})(?:-(ru|cs))?$/.exec(id);
    if (!match || !weekStart(match[1])) return null;
    return { weekId: match[1], language: match[2] || 'ru', legacy: !match[2] };
}
