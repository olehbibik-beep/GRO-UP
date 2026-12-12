import { readPhoto } from './photo-match.js?v=4';

const engine = 'https://unpkg.com/tesseract.js@6.0.1/dist/';
const fields = {
    name: /^(?:название|наименование|товар|název(?: výrobku)?|nazev(?: vyrobku)?|výrobek|product(?: name)?|description)\s*[:：–-]\s*/iu,
    sku: /^(?:артикул|арт\.?|код товара|(?:kat\.?\s*č\.?)|k[oó]d(?: zboží| výrobku)?|sku|ref|p\/n|part\s*(?:no\.?|number)|item\s*(?:no\.?|code)|art\.?\s*no\.?)\s*(?:[:：#-]\s*|\s+|$)/iu,
    unit: /^(?:ед(?:иница)?\.?\s*(?:изм\.?|измерения)|mj|měrná jednotka|unit(?: of measure)?)\s*(?:[:：]\s*|\s+|$)/iu,
    barcode: /^(?:EAN(?:[- ]?(?:8|13))?|GTIN(?:[- ]?\d{1,2})?)\s*(?:[:：]\s*|\s+|$)/iu
};
const units = new Map([
    ['шт', 'шт.'], ['ks', 'шт.'], ['pcs', 'шт.'], ['pc', 'шт.'], ['кг', 'кг'], ['kg', 'кг'],
    ['г', 'г'], ['g', 'г'], ['м', 'м'], ['m', 'м'], ['л', 'л'], ['l', 'л'], ['мл', 'мл'],
    ['ml', 'мл'], ['уп', 'уп.'], ['упак', 'уп.'], ['bal', 'уп.'], ['pack', 'уп.'],
    ['sada', 'компл.'], ['set', 'компл.'], ['компл', 'компл.']
]);
let libraryPromise;
let queue = Promise.resolve();

function labeled(lines, pattern, parse) {
    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index];
        if (!pattern.test(line)) continue;
        const rest = line.replace(pattern, '');
        const next = lines[index + 1] || '';
        const value = parse(rest || (Object.values(fields).some(field => field.test(next)) ? '' : next));
        if (value) return value;
    }
}

function article(value) {
    const token = value.toUpperCase().replace(/[‐‑‒–—]/g, '-').split(/\s/)[0];
    return /^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(token) ? token : undefined;
}

function barcode(value) {
    const digits = value.replace(/\s/g, '');
    if (!/^(?:\d{8}|\d{12,14})$/.test(digits)) return;
    let sum = 0;
    for (let index = digits.length - 1; index >= 0; index -= 1) {
        sum += Number(digits[index]) * ((digits.length - index) % 2 ? 1 : 3);
    }
    if (sum % 10 === 0) return digits;
}

function productName(value) {
    if ((value.match(/\p{L}/gu)?.length || 0) >= 3) return value.slice(0, 100);
}

function probableName(lines) {
    return lines.find(line => line.length >= 7 && line.length <= 100 && /\p{L}{3,}\s+\p{L}{2,}/u.test(line)
        && !/[=:{}<>]|[\p{P}\p{S}]{2,}/u.test(line)
        && !Object.values(fields).some(pattern => pattern.test(line))
        && !/^(?:www\.|https?:|(?:made in|изготовитель|производитель|масса|obsah|hmotnost|vyrobeno|výrobce|quantity|batch|lot|weight|date|цена)(?=[\s:]|$))/iu.test(line));
}

export function labelSuggestions(text, confidentText = text) {
    const lines = text.split(/\r?\n/).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const suggestions = {};
    const named = labeled(lines, fields.name, productName);
    const name = named || probableName(confidentText.split(/\r?\n/).map(line => line.trim()));
    if (name) suggestions.name = { value: name, priority: named ? 2 : 1 };
    const sku = labeled(lines, fields.sku, article);
    const ean = labeled(lines, fields.barcode, barcode) || lines.map(barcode).find(Boolean);
    if (sku || ean) suggestions.sku = { value: sku || ean, priority: sku ? 2 : 1 };
    const unit = labeled(lines, fields.unit, value => units.get(value.toLocaleLowerCase().replace(/\.$/, '')));
    if (unit) suggestions.unit = { value: unit, priority: 2 };
    return suggestions;
}

function pageSuggestions(data) {
    const lines = (data.blocks || []).flatMap(block => block.paragraphs).flatMap(paragraph => paragraph.lines);
    if (!lines.length) return data.confidence >= 78 ? labelSuggestions(data.text) : {};
    const textAt = threshold => lines.filter(line => line.confidence >= threshold).map(line => line.text).join('\n');
    return labelSuggestions(textAt(60), textAt(84));
}

function improveContrast(context, width, height) {
    const image = context.getImageData(0, 0, width, height);
    const pixels = image.data;
    const bins = new Uint32Array(256);
    for (let i = 0; i < pixels.length; i += 4) {
        const grey = Math.round(pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114);
        bins[grey] += 1;
        pixels[i] = pixels[i + 1] = pixels[i + 2] = grey;
    }
    const quantile = fraction => {
        let total = 0;
        for (let shade = 0; shade < bins.length; shade += 1) {
            total += bins[shade];
            if (total >= width * height * fraction) return shade;
        }
        return 255;
    };
    const dark = quantile(0.02);
    const light = quantile(0.98);
    const spread = light - dark;
    if (spread > 16) {
        const gain = Math.min(3, 255 / spread);
        for (let i = 0; i < pixels.length; i += 4) {
            pixels[i] = pixels[i + 1] = pixels[i + 2] = (pixels[i] - dark) * gain;
        }
    }
    context.putImageData(image, 0, 0);
}

function loadLibrary() {
    libraryPromise ??= new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = engine + 'tesseract.min.js';
        script.integrity = 'sha384-r1ru3tcf6FhnCFR4B7pIFG+BhFF9LlFtz/P1y4pblWn3AGs9y3lBx5SKLNf4+rED';
        script.crossOrigin = 'anonymous';
        const fail = () => {
            clearTimeout(timer);
            script.remove();
            reject(new Error('OCR library unavailable'));
        };
        const timer = setTimeout(fail, 15_000);
        script.onload = () => {
            clearTimeout(timer);
            resolve(window.Tesseract);
        };
        script.onerror = fail;
        document.head.append(script);
    }).catch(error => {
        libraryPromise = undefined;
        throw error;
    });
    return libraryPromise;
}

async function labelImage(file) {
    const image = await readPhoto(file);
    try {
        const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext('2d');
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        improveContrast(context, canvas.width, canvas.height);
        return await new Promise((resolve, reject) => canvas.toBlob(blob => {
            if (blob) resolve(blob);
            else reject(new Error('Cannot prepare label image'));
        }, 'image/jpeg', 0.9));
    } finally {
        image.close?.();
    }
}

async function recognize(file) {
    const [library, input] = await Promise.all([loadLibrary(), labelImage(file)]);
    let worker;
    let expired = false;
    let timer;
    const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => {
            expired = true;
            reject(new Error('OCR timed out'));
        }, 42_000);
    });
    const text = async () => {
        worker = await library.createWorker('eng+rus+ces', 1, {
            workerPath: engine + 'worker.min.js',
            corePath: 'https://unpkg.com/tesseract.js-core@6.0.0',
            langPath: 'https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/4.1.0',
            gzip: false
        });
        if (expired) {
            await worker.terminate();
            return '';
        }
        const read = async mode => {
            await worker.setParameters({ tessedit_pageseg_mode: mode });
            const { data } = await worker.recognize(input, { rotateAuto: true }, { text: true, blocks: true });
            return pageSuggestions(data);
        };
        const first = await read('11');
        if (expired || (first.name?.priority === 2 && first.sku)) return first;
        const second = await read('6');
        for (const [field, hint] of Object.entries(second)) {
            if (hint.priority > (first[field]?.priority || 0)) first[field] = hint;
        }
        return first;
    };
    try {
        return await Promise.race([text(), deadline]);
    } finally {
        clearTimeout(timer);
        await worker?.terminate();
    }
}

export function recognizeLabel(file, signal) {
    const next = queue.then(() => signal?.aborted ? {} : recognize(file));
    queue = next.catch(() => {});
    return next;
}
