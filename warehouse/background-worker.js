import { env, InferenceSession, Tensor } from 'https://unpkg.com/onnxruntime-web@1.22.0/dist/ort.wasm.min.mjs';

const size = 320;
const runtime = 'https://unpkg.com/onnxruntime-web@1.22.0/dist/';
const modelUrl = 'https://huggingface.co/edgetools/u2netp/resolve/25dee37/u2netp.onnx';
const modelHash = '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8';
const mean = [0.485, 0.456, 0.406];
const deviation = [0.229, 0.224, 0.225];
let sessionPromise;

env.wasm.numThreads = 1;
env.wasm.wasmPaths = runtime;

async function loadModel() {
    const response = await fetch(modelUrl);
    if (!response.ok) throw new Error('Foreground model unavailable');
    const model = await response.arrayBuffer();
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', model));
    const hash = [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
    if (hash !== modelHash) throw new Error('Unexpected foreground model');
    return InferenceSession.create(model, { executionProviders: ['wasm'] });
}

self.onmessage = async ({ data: { id, pixels } }) => {
    try {
        sessionPromise ??= loadModel().catch(error => {
            sessionPromise = undefined;
            throw error;
        });
        const session = await sessionPromise;
        const area = size * size;
        const input = new Float32Array(area * 3);
        for (let channel = 0; channel < 3; channel += 1) {
            for (let pixel = 0; pixel < area; pixel += 1) {
                input[channel * area + pixel] = (pixels[pixel * 4 + channel] / 255 - mean[channel]) / deviation[channel];
            }
        }
        const results = await session.run({ [session.inputNames[0]]: new Tensor('float32', input, [1, 3, size, size]) });
        const mask = results[session.outputNames[0]].data;
        const values = new Float32Array(mask);
        self.postMessage({ id, values }, [values.buffer]);
    } catch {
        self.postMessage({ id, values: null });
    }
};
