import { locale, t } from './language.js';

const zone = 'Europe/Prague';
const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short' });
const zoneOffset = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' });
const dayMs = 86_400_000;

function shiftDate(iso, days) {
    return new Date(Date.parse(`${iso}T00:00:00Z`) + days * dayMs).toISOString().slice(0, 10);
}

function localMidnight(iso) {
    const utc = new Date(`${iso}T00:00:00Z`);
    const offsetName = zoneOffset.formatToParts(utc).find(part => part.type === 'timeZoneName').value;
    const match = /GMT([+-])(\d{2}):(\d{2})/.exec(offsetName);
    const minutes = match ? (Number(match[2]) * 60 + Number(match[3])) * (match[1] === '-' ? -1 : 1) : 0;
    return new Date(utc.getTime() - minutes * 60_000);
}

export function defaultPeriods(now = new Date()) {
    const today = localDate.format(now);
    return { from1: shiftDate(today, -13), to1: shiftDate(today, -7), from2: shiftDate(today, -6), to2: today };
}

export function reportPeriod(from, to) {
    if (!from || !to || from > to) throw new Error('В каждом периоде дата «С» должна быть не позже даты «По».');
    const start = localMidnight(from);
    const end = localMidnight(shiftDate(to, 1));
    const printDate = new Intl.DateTimeFormat(locale(), { timeZone: zone, dateStyle: 'short' });
    const label = [from, to].map(date => printDate.format(new Date(`${date}T12:00:00Z`))).join(' — ');
    return { start, end, label };
}

function sumUnit(amount, unit, signed = false) {
    const magnitude = amount < 0n ? -amount : amount;
    const decimals = String(magnitude % 1000n).padStart(3, '0').replace(/0+$/, '');
    const sign = amount < 0n ? '−' : signed && amount > 0n ? '+' : '';
    const integer = new Intl.NumberFormat(locale());
    const separator = locale() === 'en-GB' ? '.' : ',';
    return `${sign}${integer.format(magnitude / 1000n)}${decimals ? separator + decimals : ''} ${unit}`;
}

export function compareMovements(first, second, products) {
    const totals = new Map();
    [first, second].forEach((entries, index) => {
        for (const { sku, unit, name, stockAfter, direction, amount } of entries) {
            if (!totals.has(sku)) {
                totals.set(sku, {
                    item: products.get(sku) || { name, unit, stock: stockAfter },
                    receipts: [0n, 0n], issues: [0n, 0n]
                });
            }
            const row = totals.get(sku);
            const column = direction === 'in' ? row.receipts : row.issues;
            column[index] += BigInt(amount);
        }
    });
    return [...totals].sort((a, b) => a[1].item.name.localeCompare(b[1].item.name, locale())).map(([sku, row]) => {
        const { item: { unit, stock, name }, receipts, issues } = row;
        const delta = receipts[1] - receipts[0];
        return [
            `${name} · ${sku}`, sumUnit(receipts[0], unit), sumUnit(receipts[1], unit),
            sumUnit(delta, unit, true), sumUnit(issues[0], unit), sumUnit(issues[1], unit), sumUnit(BigInt(stock), unit)
        ];
    });
}

export function makeTable(headers, rows, caption) {
    const table = document.createElement('table');
    table.className = 'report-table';
    if (caption) table.createCaption().textContent = caption;
    const heading = table.createTHead().insertRow();
    for (const name of headers) {
        const cell = document.createElement('th');
        cell.scope = 'col';
        cell.textContent = t(name);
        heading.append(cell);
    }
    const body = table.createTBody();
    for (const values of rows) {
        const row = body.insertRow();
        for (const value of values) row.insertCell().textContent = value;
    }
    return table;
}

const printOutput = () => document.getElementById('print-output');

export function printDocument(title, content) {
    const output = printOutput();
    const heading = document.createElement('h2');
    heading.textContent = t(title);
    output.replaceChildren(heading, content);
    document.body.classList.add('printing');
    window.print();
}

window.addEventListener('afterprint', () => {
    document.body.classList.remove('printing');
    printOutput().replaceChildren();
});

export function printLabels(items) {
    const labels = document.createElement('div');
    labels.className = 'print-labels';
    for (const item of items) {
        const label = document.createElement('div');
        label.className = 'print-label';
        const name = document.createElement('strong');
        name.textContent = item.name;
        const details = document.createElement('span');
        details.textContent = [item.id, item.shelf, item.unit].filter(Boolean).join(' · ');
        label.append(name, details);
        labels.append(label);
    }
    printDocument('Наклейки для полок', labels);
}
