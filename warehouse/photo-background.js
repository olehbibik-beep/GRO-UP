const size = 320;
let worker;
let nextId = 0;
const pending = new Map();

export function newCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

function requestMask(source) {
    if (!worker) {
        worker = new Worker(new URL('./background-worker.js', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data: { id, values } }) => pending.get(id)?.(values);
        worker.onerror = () => {
            for (const complete of pending.values()) complete(null);
            worker.terminate();
            worker = undefined;
        };
    }
    const sample = newCanvas(size, size);
    const resized = sample.getContext('2d', { willReadFrequently: true });
    resized.drawImage(source, 0, 0, size, size);
    const pixels = resized.getImageData(0, 0, size, size).data;
    const id = ++nextId;
    return new Promise(resolve => {
        const timer = setTimeout(() => pending.get(id)?.(null), 25_000);
        pending.set(id, values => {
            clearTimeout(timer);
            pending.delete(id);
            resolve(values);
        });
        worker.postMessage({ id, pixels }, [pixels.buffer]);
    });
}

function whitenBackground(source, values) {
    if (!values || values.length !== size * size) return null;
    const mask = newCanvas(size, size);
    const context = mask.getContext('2d');
    const alpha = context.createImageData(size, size);
    let left = size, top = size, right = 0, bottom = 0, area = 0;
    for (let pixel = 0; pixel < values.length; pixel += 1) {
        const strength = values[pixel];
        alpha.data[pixel * 4 + 3] = 255 * Math.max(0, Math.min(1, (strength - 0.2) / 0.55));
        if (strength < 0.55) continue;
        const x = pixel % size;
        const y = Math.floor(pixel / size);
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
        area += 1;
    }
    if (area < values.length * 0.025 || area > values.length * 0.9) return null;
    context.putImageData(alpha, 0, 0);

    const isolated = newCanvas(source.width, source.height);
    const layer = isolated.getContext('2d');
    layer.drawImage(source, 0, 0);
    layer.globalCompositeOperation = 'destination-in';
    layer.drawImage(mask, 0, 0, source.width, source.height);

    const pad = Math.round(Math.max(right - left, bottom - top) * 0.08);
    const x = Math.floor(Math.max(0, left - pad) * source.width / size);
    const y = Math.floor(Math.max(0, top - pad) * source.height / size);
    const width = Math.ceil(Math.min(size, right + pad + 1) * source.width / size) - x;
    const height = Math.ceil(Math.min(size, bottom + pad + 1) * source.height / size) - y;
    const result = newCanvas(width, height);
    const output = result.getContext('2d');
    output.fillStyle = '#fff';
    output.fillRect(0, 0, width, height);
    output.drawImage(isolated, -x, -y);
    return result;
}

export async function isolateProduct(source) {
    try {
        return whitenBackground(source, await requestMask(source));
    } catch {
        return null;
    }
}
