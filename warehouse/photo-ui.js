import { bestPhotoMatches, preparePhoto } from './photo-match.js';
import { formatQuantity } from './stock.js';

export function setupPhotos({ byId, getStore, getProducts, openMovement, showMessage, errorText }) {
    const scanList = byId('scan-results');
    const photosList = byId('item-photos');
    const photosDialog = byId('photos-dialog');
    const scanUrls = [];
    const referenceUrls = [];
    const searchField = byId('scan-search');
    const addReference = byId('add-reference');
    let matches = [];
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
        const term = searchField.value.trim().toLocaleLowerCase();
        const hits = term
            ? [...products.values()].filter(item => [item.name, item.id, item.shelf || '']
                .some(value => value.toLocaleLowerCase().includes(term))).slice(0, 20).map(item => ({ sku: item.id }))
            : matches;
        const direction = byId('scan-direction').value;
        const rows = hits.flatMap(hit => {
            const item = products.get(hit.sku);
            if (!item) return [];
            const row = document.createElement('li');
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'button scan-result';
            button.dataset.sku = item.id;
            button.disabled = direction === 'out' && item.stock === 0;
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
        showMessage('scan-status', term ? (rows.length ? '' : 'Товары не найдены.') : scanMessage);
    }

    async function scanPhoto(file) {
        const generation = ++scanGeneration;
        searchField.value = '';
        matches = [];
        scanMessage = 'Ищем похожие товары…';
        renderSearch();
        try {
            const references = await getStore().getPhotos();
            if (generation !== scanGeneration) return;
            if (!references.length) {
                scanMessage = 'В базе ещё нет эталонных фото. Добавьте фото в карточке товара.';
                return;
            }
            const { signature } = await preparePhoto(file);
            if (generation !== scanGeneration) return;
            matches = bestPhotoMatches(signature, references, getProducts());
            scanMessage = matches.length ? 'Проверьте товар перед операцией.' : 'Совпадений нет. Попробуйте другой ракурс или поиск по артикулу.';
        } catch (error) {
            if (generation === scanGeneration) scanMessage = errorText(error);
        } finally {
            if (generation === scanGeneration) renderSearch();
        }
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
            item.title = `${actor} · ${createdAt.toDate().toLocaleString('ru')}`;
            item.append(imageFromBytes(thumbnail, referenceUrls));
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
    linkFile('upload-photo', 'scan-upload-file', scanPhoto);
    linkFile('add-reference', 'reference-file', addPhoto);
    searchField.addEventListener('input', renderSearch);
    byId('scan-direction').addEventListener('change', renderSearch);
    scanList.addEventListener('click', event => {
        const id = event.target.closest('button')?.dataset.sku;
        const item = getProducts().get(id);
        if (item) openMovement(item, byId('scan-direction').value);
    });
    photosDialog.querySelector('[data-close]').addEventListener('click', closePhotos);
    photosDialog.addEventListener('cancel', event => {
        event.preventDefault();
        closePhotos();
    });

    return {
        openPhotos, renderSearch,
        reset() {
            scanGeneration += 1;
            matches = [];
            scanMessage = '';
            searchField.value = '';
            renderSearch();
            closePhotos();
        }
    };
}
