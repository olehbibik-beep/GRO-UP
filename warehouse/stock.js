import { locale } from './language.js';

export const MAX_QUANTITY = 999_999_999_999;

const quantityFormats = new Map();

export function parseQuantity(raw, { allowZero = false } = {}) {
    const text = raw.trim();
    const parts = /^(\d{1,9})(?:[,.](\d{1,3}))?$/.exec(text);
    if (!parts) throw new Error('Введите количество с точностью до трёх знаков после запятой.');

    const [, whole, decimal = ''] = parts;
    const scaled = Number(whole) * 1000 + Number(decimal.padEnd(3, '0'));
    if (scaled === 0 && !allowZero) throw new Error('Количество должно быть больше нуля.');
    return scaled;
}

export function calculateStock(previous, direction, amount) {
    const next = direction === 'in' ? previous + amount : previous - amount;
    if (next < 0) throw new Error('Недостаточно товара для расхода. Проверьте текущий остаток.');
    if (next > MAX_QUANTITY) throw new Error('Достигнут максимальный остаток для одного товара.');
    return next;
}

export function formatQuantity(value) {
    const language = locale();
    if (!quantityFormats.has(language)) quantityFormats.set(language, new Intl.NumberFormat(language, { maximumFractionDigits: 3 }));
    return quantityFormats.get(language).format(value / 1000);
}

export function needsStock({ stock, minimum }) {
    return stock <= minimum;
}
