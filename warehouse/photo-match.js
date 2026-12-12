import { isolateProduct, newCanvas } from './photo-background.js';

export const PHOTO_MODEL = 'mobilenet-v2-075-v1';
const PHOTO_SIZE = 224;
const MAX_PHOTO_BYTES = 40 * 1024;
let worker;
let sequence = 0;
const pending = new Map();

function getWorker() {
    if (worker) return worker;
    worker = new Worker(new URL('./photo-worker.js?v=2', import.meta.url));
    worker.onmessage = ({ data: { id, signature, error } }) => {
        const request = pending.get(id);
        if (!request) return;
        pending.delete(id);
        if (error) request.reject(new Error(error));
        else request.resolve(new Uint8Array(signature));
    };
    worker.onerror = () => {
        for (const request of pending.values()) request.reject(new Error('Поиск по фото временно недоступен.'));
        pending.clear();
        worker.terminate();
        worker = undefined;
    };
    return worker;
}

export async function readPhoto(file) {
    if (file.size > 32 * 1024 * 1024) throw new Error('Выберите фото размером до 32 МБ.');
    try {
        if (typeof createImageBitmap === 'function') return await createImageBitmap(file);
        const source = URL.createObjectURL(file);
        const image = new Image();
        try {
            image.src = source;
            await image.decode();
            return image;
        } finally {
            URL.revokeObjectURL(source);
        }
    } catch {
        throw new Error('Откройте снимок в формате JPEG, PNG или WebP.');
    }
}

function signatureFor(source, centerCrop) {
    const canvas = newCanvas(PHOTO_SIZE, PHOTO_SIZE);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
    if (centerCrop) {
        const side = Math.min(source.width, source.height);
        context.drawImage(source, (source.width - side) / 2, (source.height - side) / 2,
            side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
    } else {
        const scale = PHOTO_SIZE / Math.max(source.width, source.height);
        const width = source.width * scale, height = source.height * scale;
        context.drawImage(source, (PHOTO_SIZE - width) / 2, (PHOTO_SIZE - height) / 2, width, height);
    }
    const pixels = context.getImageData(0, 0, PHOTO_SIZE, PHOTO_SIZE);
    const imageWorker = getWorker();
    const id = ++sequence;
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error('Загрузка модели заняла слишком много времени. Попробуйте ещё раз.'));
        }, 90_000);
        pending.set(id, {
            resolve: result => { clearTimeout(timer); resolve(result); },
            reject: error => { clearTimeout(timer); reject(error); }
        });
        imageWorker.postMessage({ id, image: pixels }, [pixels.data.buffer]);
    });
}

function scaledPhoto(image, maxSide) {
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
    const canvas = newCanvas(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
}

async function compressedPhoto(source) {
    for (const side of [640, 480, 320, 224]) {
        const canvas = scaledPhoto(source, side);
        for (const quality of [0.8, 0.64, 0.5]) {
            const jpg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
            if (jpg && jpg.size <= MAX_PHOTO_BYTES) return new Uint8Array(await jpg.arrayBuffer());
        }
    }
    throw new Error('Не удалось подготовить фото.');
}

export async function preparePhoto(file, { keepThumbnail = false, cleanBackground = true, compareLegacy = false } = {}) {
    const image = await readPhoto(file);
    let source;
    try {
        source = scaledPhoto(image, 960);
    } finally {
        image.close?.();
    }
    const isolated = cleanBackground ? await isolateProduct(source) : null;
    const selected = isolated || source;
    const [signature, legacySignature, thumbnail] = await Promise.all([
        signatureFor(selected, !isolated),
        compareLegacy && isolated ? signatureFor(source, true) : undefined,
        keepThumbnail ? compressedPhoto(selected) : undefined
    ]);
    return { thumbnail, signature, legacySignature, backgroundRemoved: Boolean(isolated), model: PHOTO_MODEL };
}

function similarity(left, right) {
    if (left.byteLength !== right.byteLength) return -1;
    const a = new Int8Array(left.buffer, left.byteOffset, left.byteLength);
    const b = new Int8Array(right.buffer, right.byteOffset, right.byteLength);
    let dot = 0, normA = 0, normB = 0;
    for (let index = 0; index < a.length; index += 1) {
        dot += a[index] * b[index];
        normA += a[index] * a[index];
        normB += b[index] * b[index];
    }
    return normA && normB ? dot / Math.sqrt(normA * normB) : -1;
}

export function bestPhotoMatches(signature, references, products, legacySignature) {
    const ranked = new Map();
    for (const reference of references) {
        if (!products.has(reference.sku) || reference.model !== PHOTO_MODEL) continue;
        const score = Math.max(similarity(signature, reference.signature),
            legacySignature ? similarity(legacySignature, reference.signature) : -1);
        if (score < 0.55 || score <= (ranked.get(reference.sku)?.score ?? -1)) continue;
        ranked.set(reference.sku, { ...reference, score });
    }
    return [...ranked.values()].sort((a, b) => b.score - a.score).slice(0, 4);
}
