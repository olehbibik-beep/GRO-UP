let modelPromise;

async function loadModel() {
    importScripts('https://unpkg.com/@tensorflow/tfjs@4.22.0/dist/tf.min.js');
    importScripts('https://unpkg.com/@tensorflow-models/mobilenet@2.1.1/dist/mobilenet.min.js');
    await tf.setBackend('cpu');
    return mobilenet.load({ version: 2, alpha: 0.75 });
}

self.onmessage = async ({ data: { id, image } }) => {
    let activation;
    try {
        modelPromise ??= loadModel();
        const model = await modelPromise;
        activation = model.infer(image, true);
        const values = await activation.data();
        const scale = 127 / Math.max(...values.map(Math.abs));
        if (!Number.isFinite(scale)) throw new Error('Empty image vector');
        const signature = Int8Array.from(values, value => Math.round(value * scale));
        self.postMessage({ id, signature: signature.buffer }, [signature.buffer]);
    } catch (error) {
        if (!activation) modelPromise = undefined;
        self.postMessage({ id, error: 'Не удалось обработать фото. Проверьте интернет или найдите товар вручную.' });
    } finally {
        activation?.dispose();
    }
};
