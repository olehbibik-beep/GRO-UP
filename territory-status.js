const territoryDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit'
});

function calendarDay(value) {
    if (!value) return null;
    const date = new Date(value.toDate?.() || value);
    if (!Number.isFinite(date.getTime())) return null;
    const parts = Object.fromEntries(territoryDate.formatToParts(date).map(({ type, value }) => [type, Number(value)]));
    return new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
}

export function reusableAfter(returnedAt) {
    const returned = calendarDay(returnedAt);
    if (!returned) return null;
    const nextMonthEnd = new Date(Date.UTC(returned.getUTCFullYear(), returned.getUTCMonth() + 2, 0));
    return new Date(Date.UTC(returned.getUTCFullYear(), returned.getUTCMonth() + 1,
        Math.min(returned.getUTCDate(), nextMonthEnd.getUTCDate())));
}

export function describeTerritories(maps, records, now = new Date()) {
    const active = new Map();
    const availableDays = new Map();
    for (const record of records) {
        const number = Number(record.number);
        if (record.status === 'active') active.set(number, record);
        if (record.status !== 'returned') continue;
        const date = reusableAfter(record.returnedAt);
        if (date && (!availableDays.has(number) || date > availableDays.get(number))) availableDays.set(number, date);
    }
    const today = calendarDay(now);
    return Object.entries(maps).map(([id, map]) => {
        const number = Number(id);
        const worker = active.get(number);
        const availableOn = availableDays.get(number);
        const status = worker ? 'active' : availableOn > today ? 'waiting' : 'available';
        return { ...map, number, status, availableOn, userName: worker?.userName };
    }).filter(territory => Number.isInteger(territory.number) && territory.number > 0)
        .sort((a, b) => a.number - b.number);
}
