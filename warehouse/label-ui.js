import { preparePhoto } from './photo-match.js?v=4';
import { recognizeLabel } from './label-recognition.js?v=4';
import { t } from './language.js';

export function setupLabelCapture(form, byId, showMessage) {
    const panel = byId('item-label-panel');
    const takeLabel = byId('take-label-photo');
    const labelFile = byId('item-label-file');
    const save = form.querySelector('[type="submit"]');
    const edited = new Set();
    const accepted = new Map();
    const hintFields = ['name', 'sku', 'unit'];
    let active;
    let firstPhoto;
    let labelPhoto;
    let preparingLabel = false;

    function applyHints(hints) {
        for (const [field, hint] of Object.entries(hints)) {
            if (edited.has(field) || hint.priority < (accepted.get(field) || 0)) continue;
            form.elements[field].value = hint.value;
            accepted.set(field, hint.priority);
        }
    }

    function clear() {
        active?.abort();
        active = undefined;
        if (preparingLabel) save.disabled = false;
        preparingLabel = false;
        firstPhoto = undefined;
        labelPhoto = undefined;
        edited.clear();
        accepted.clear();
        takeLabel.disabled = false;
        takeLabel.textContent = t('Снять этикетку');
        panel.hidden = true;
        showMessage('item-label-status', '');
    }

    async function readFirst(file, session) {
        try {
            const hints = await recognizeLabel(file, session.signal);
            if (session !== active) return;
            applyHints(hints);
            if (!preparingLabel) showMessage('item-label-status', Object.keys(hints).length
                ? 'Проверьте подсказки из фото.' : 'Снимите этикетку крупным планом для подсказок.');
        } catch {
            if (session === active && !preparingLabel) showMessage('item-label-status', 'Можно заполнить поля вручную или снять этикетку ещё раз.');
        }
    }

    async function readSecond(file) {
        if (!active || preparingLabel || form.inert) return;
        const session = active;
        preparingLabel = true;
        save.disabled = true;
        takeLabel.disabled = true;
        showMessage('item-label-status', 'Читаем этикетку…');
        const [hints, photo] = await Promise.allSettled([
            recognizeLabel(file, session.signal), preparePhoto(file, { keepThumbnail: true, cleanBackground: false })
        ]);
        if (session !== active) return;
        preparingLabel = false;
        save.disabled = false;
        takeLabel.disabled = false;
        if (photo.status === 'fulfilled') {
            labelPhoto = photo.value;
            takeLabel.textContent = t('Переснять этикетку');
        }
        if (hints.status === 'fulfilled') applyHints(hints.value);
        let status = 'Проверьте подсказки из фото.';
        if (!accepted.size) status = 'Заполните поля вручную или переснимите этикетку.';
        if (photo.status === 'rejected' && accepted.size) status = 'Этикетка обработана. Сохраним сделанные ранее снимки.';
        showMessage('item-label-status', status);
    }

    form.addEventListener('input', ({ target }) => {
        if (active && hintFields.includes(target.name)) edited.add(target.name);
    });
    takeLabel.addEventListener('click', () => labelFile.click());
    labelFile.addEventListener('change', () => {
        const file = labelFile.files[0];
        labelFile.value = '';
        if (file) readSecond(file);
    });

    return {
        clear,
        start(capture) {
            clear();
            if (!capture) return;
            active = new AbortController();
            firstPhoto = capture.reference;
            panel.hidden = false;
            showMessage('item-label-status', 'Читаем текст на фото…');
            readFirst(capture.file, active);
        },
        references: () => [firstPhoto, labelPhoto].filter(Boolean),
        preparing: () => preparingLabel
    };
}
