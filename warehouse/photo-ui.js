import { bestPhotoMatches, preparePhoto } from './photo-match.js?v=4';
import { formatQuantity } from './stock.js?v=4';
import { locale, t } from './language.js';

export function setupPhotos({ byId, getStore, getProducts, openMovement, openNewItem, showMessage, errorText, enlarge, onPhotoSaved }) {
    const scanList = byId('scan-results');
    const photosList = byId('item-photos');
    const photosDialog = byId('photos-dialog');
    const scanUrls = [];
    const referenceUrls = [];
    const scanAdd = byId('scan-add-item');
    const addReference = byId('add-reference');
    let matches = [];
    let capturedPhoto;
    let scanGeneration = 0;
    let referenceGeneration = 0;
    let referenceSku;
    let scanMessage = '';
    let addingReference = false;

    function clearImages(urls) {
        urls.splice(0).forEach(url => URL.revokeObjectURL(url));
    }

    function imageFromBytes(thumbnail, urls) {
        const image = document.createElement('img');
        const url = URL.createObjectURL(new Blob([thumbnail], { type: 'image/jpeg' }));
        urls.push(url);
        image.src = url;
        image.alt = '';
        return image;
    }

    function renderSearch() {
        clearImages(scanUrls);
        const products = getProducts();
        const rows = matches.flatMap(hit => {
            const item = products.get(hit.sku);
            if (!item) return [];
            const row = document.createElement('li');
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'button scan-result';
            button.dataset.sku = item.id;
            const text = document.createElement('div');
            const name = document.createElement('strong');
            const details = document.createElement('span');
            name.textContent = item.name;
            details.textContent = [item.id, item.shelf, `${formatQuantity(item.stock)} ${item.unit}`].filter(Boolean).join(' · ');
            details.className = 'muted meta';
            text.append(name, details);
            if (hit.thumbnail) button.append(imageFromBytes(hit.thumbnail, scanUrls));
            button.append(text);
            row.append(button);
            return [row];
        });
        scanList.replaceChildren(...rows);
        showMessage('scan-status', scanMessage);
        scanAdd.hidden = !capturedPhoto;
        scanAdd.classList.toggle('button-primary', rows.length === 0);
        scanAdd.classList.toggle('button-subtle', rows.length > 0);
        scanAdd.textContent = t(rows.length ? 'Моего товара нет в списке' : 'Добавить товар');
    }

    async function scanPhoto(file) {
        const generation = ++scanGeneration;
        showMessage('workspace-status', '');
        capturedPhoto = undefined;
        matches = [];
        scanMessage = 'Ищем похожие товары…';
        renderSearch();
        try {
            const [references, photo] = await Promise.all([
                getStore().getPhotos(), preparePhoto(file, { keepThumbnail: true, compareLegacy: true })
            ]);
            if (generation !== scanGeneration) return;
            capturedPhoto = { reference: photo, file };
            matches = bestPhotoMatches(photo.signature, references, getProducts(), photo.legacySignature);
            scanMessage = matches.length ? 'Выберите товар.' : 'Совпадений нет.';
        } catch (error) {
            if (generation === scanGeneration) scanMessage = errorText(error);
        } finally {
            if (generation === scanGeneration) renderSearch();
        }
    }

    function clearScan() {
        scanGeneration += 1;
        matches = [];
        capturedPhoto = undefined;
        scanMessage = '';
        renderSearch();
    }

    function closePhotos() {
        referenceGeneration += 1;
        referenceSku = undefined;
        addingReference = false;
        addReference.disabled = false;
        clearImages(referenceUrls);
        photosList.replaceChildren();
        if (photosDialog.open) photosDialog.close();
    }

    async function loadReferences(sku, generation) {
        const references = await getStore().getPhotos(sku);
        if (generation !== referenceGeneration) return;
        clearImages(referenceUrls);
        photosList.replaceChildren(...references.map(({ thumbnail, actor, createdAt }) => {
            const item = document.createElement('li');
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'photo-zoom';
            button.setAttribute('aria-label', t('Увеличить фото'));
            button.title = `${actor} · ${createdAt.toDate().toLocaleString(locale())}`;
            const image = imageFromBytes(thumbnail, referenceUrls);
            button.append(image);
            button.addEventListener('click', () => enlarge(image.src, getProducts().get(sku)?.name));
            item.append(button);
            return item;
        }));
        showMessage('photo-status', references.length ? '' : 'Снимите товар крупным планом. Для похожих товаров добавьте ракурс с маркировкой.');
    }

    async function openPhotos(item) {
        referenceSku = item.id;
        const generation = ++referenceGeneration;
        byId('photos-item').textContent = `${item.name} · ${item.id}`;
        showMessage('photo-status', 'Загружаем фото…');
        photosDialog.showModal();
        try {
            await loadReferences(item.id, generation);
        } catch (error) {
            if (generation === referenceGeneration) showMessage('photo-status', errorText(error));
        }
    }

    async function addPhoto(file) {
        const sku = referenceSku;
        const generation = referenceGeneration;
        if (!sku || addingReference) return;
        addingReference = true;
        addReference.disabled = true;
        showMessage('photo-status', 'Обрабатываем фото…');
        try {
            const photo = await preparePhoto(file, { keepThumbnail: true });
            if (generation !== referenceGeneration) return;
            await getStore().addPhoto({ ...photo, sku, id: crypto.randomUUID() });
            if (generation !== referenceGeneration) return;
            onPhotoSaved(sku);
            await loadReferences(sku, generation);
            if (generation === referenceGeneration) showMessage('photo-status', 'Фото добавлено.');
        } catch (error) {
            if (generation === referenceGeneration) showMessage('photo-status', errorText(error));
        } finally {
            if (generation === referenceGeneration) {
                addingReference = false;
                addReference.disabled = false;
            }
        }
    }

    function linkFile(buttonId, inputId, callback) {
        const input = byId(inputId);
        byId(buttonId).addEventListener('click', () => input.click());
        input.addEventListener('change', () => {
            const file = input.files[0];
            input.value = '';
            if (file) callback(file);
        });
    }

    linkFile('take-photo', 'scan-camera-file', scanPhoto);
    linkFile('add-reference', 'reference-file', addPhoto);
    scanAdd.addEventListener('click', () => {
        if (capturedPhoto) openNewItem(capturedPhoto);
    });
    scanList.addEventListener('click', event => {
        const id = event.target.closest('button')?.dataset.sku;
        const item = getProducts().get(id);
        if (item) openMovement(item);
    });
    photosDialog.querySelector('[data-close]').addEventListener('click', closePhotos);
    photosDialog.addEventListener('cancel', event => {
        event.preventDefault();
        closePhotos();
    });

    return {
        openPhotos, renderSearch, clearScan,
        reset() {
            clearScan();
            closePhotos();
        }
    };
}
