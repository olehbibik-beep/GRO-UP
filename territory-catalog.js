import { addTerritoryBasemap } from './territory-basemap.js?v=1';
import { createTerritoryLocation } from './territory-location.js?v=2';

const colors = {
    available: { line: '#287259', card: 'territory-card-available' },
    waiting: { line: '#64748b', card: 'territory-card-waiting' },
    active: { line: '#b45330', card: 'territory-card-active' }
};
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => entities[character]);

function safeMapUrl(url) {
    try {
        const address = new URL(url, window.location.href);
        return url && ['https:', 'http:'].includes(address.protocol) ? address.href : '';
    } catch { return ''; }
}

export function createTerritoryCatalog({ boundary, load, assign, notify, translate, locale }) {
    const id = name => document.getElementById(name);
    const modal = id('take-terr-modal');
    const list = id('available-terr-list');
    const mapPane = id('available-terr-map-container');
    const message = id('territory-catalog-status');
    const mapButton = id('show-territory-map');
    const listButton = id('show-territory-list');
    const dateFormat = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    let catalog = [];
    let version = 0;
    let map;
    let mapLayers;
    let mapLocation;
    let polygonBounds;
    let frame;
    const polygons = new Map();
    const assigning = new Set();

    function statusText(territory) {
        if (territory.status === 'waiting') {
            return translate('territory_available_on').replace('{date}', dateFormat.format(territory.availableOn));
        }
        if (territory.status === 'active' && territory.userName) {
            return `${translate('territory_active')} · ${territory.userName}`;
        }
        return translate(`territory_${territory.status}`);
    }

    function claimButton(territory) {
        return territory.status === 'available' ? `<button type="button" data-claim="${territory.number}" class="territory-claim min-h-10 rounded-lg px-3 text-xs font-semibold">${translate('territory_claim')}</button>` : '';
    }

    function renderList() {
        list.innerHTML = catalog.map(territory => {
            const url = safeMapUrl(territory.url || territory.imageUrl);
            const geoLink = polygons.has(territory.number) || (window.L && territory.polygon?.length >= 3)
                ? `<button type="button" data-on-map="${territory.number}" class="min-h-10 rounded-lg bg-white px-3 text-xs font-semibold text-slate-700">${translate('open_map')}</button>`
                : url ? `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer" class="inline-flex min-h-10 items-center rounded-lg bg-white px-3 text-xs font-semibold text-slate-700">${translate('open_map')}</a>` : '';
            return `<article data-territory-status="${territory.status}" class="flex min-w-0 flex-col justify-between gap-2 rounded-lg p-3 ${colors[territory.status].card}">
                <div class="min-w-0">
                    <h3 class="break-words text-sm font-bold">№ ${territory.number}${territory.city ? ` · ${escape(territory.city)}` : ''}</h3>
                    ${territory.status !== 'available' ? `<p class="mt-1 break-words text-xs font-medium">${escape(statusText(territory))}</p>` : ''}
                </div>
                ${geoLink || territory.status === 'available' ? `<div class="flex flex-wrap gap-2">${geoLink}${claimButton(territory)}</div>` : ''}
            </article>`;
        }).join('');
    }

    function renderMap() {
        if (!map) {
            map = L.map('available-terr-map').setView([49.974, 12.700], 12);
            addTerritoryBasemap(map, id('available-aerial-view'), translate);
            mapLocation = createTerritoryLocation(map, id('available-location-btn'), id('available-location-status'), translate, id('available-recenter-btn'));
            map.on('zoomend', () => map.getContainer().classList.toggle('territory-overview', map.getZoom() < 13));
        }
        mapLocation.stop();
        mapLayers?.remove();
        mapLayers = L.layerGroup().addTo(map);
        polygons.clear();
        polygonBounds = L.latLngBounds();
        L.polygon(boundary, { color: '#475569', weight: 2, fill: false, dashArray: '6, 6', interactive: false }).addTo(mapLayers);
        for (const territory of catalog) {
            if (!Array.isArray(territory.polygon) || territory.polygon.length < 3) continue;
            const color = colors[territory.status].line;
            const layer = L.polygon(territory.polygon.map(point => [point.lat, point.lng]), {
                color, weight: 3, dashArray: '6 5', fillColor: color, fillOpacity: 0.20
            }).addTo(mapLayers);
            const content = document.createElement('div');
            content.className = 'min-w-[7rem] break-words text-slate-800';
            content.innerHTML = `<strong>№ ${territory.number}${territory.city ? ` · ${escape(territory.city)}` : ''}</strong>
                ${territory.status === 'available' ? `<div class="mt-2">${claimButton(territory)}</div>` : `<p>${escape(statusText(territory))}</p>`}`;
            content.querySelector('[data-claim]')?.addEventListener('click', event => claim(event.currentTarget));
            layer.bindPopup(content);
            layer.bindTooltip(String(territory.number), {
                permanent: true, direction: 'center', className: 'territory-number-label'
            });
            polygons.set(territory.number, layer);
            polygonBounds.extend(layer.getBounds());
        }
        map.getContainer().classList.toggle('territory-overview', map.getZoom() < 13);
    }

    function showView(showMap, number) {
        cancelAnimationFrame(frame);
        mapPane.hidden = !showMap;
        list.hidden = showMap;
        mapButton.setAttribute('aria-pressed', String(showMap));
        listButton.setAttribute('aria-pressed', String(!showMap));
        if (!showMap) {
            mapLocation?.stop();
            return;
        }
        if (!polygons.size) renderMap();
        frame = requestAnimationFrame(() => {
            map.invalidateSize({ pan: false });
            const selected = polygons.get(number);
            if (selected) {
                map.fitBounds(selected.getBounds(), { padding: [28, 28], maxZoom: 17, animate: false });
                selected.openPopup();
            } else if (polygonBounds.isValid()) map.fitBounds(polygonBounds, { padding: [26, 26], animate: false });
        });
    }

    async function open(preferMap = true) {
        const current = ++version;
        modal.classList.replace('hidden', 'flex');
        showView(false);
        list.innerHTML = '';
        mapButton.disabled = true;
        message.textContent = translate('loading');
        try {
            const loaded = await load();
            if (current !== version) return;
            catalog = loaded;
            polygons.clear();
            const hasMap = window.L && catalog.some(territory => territory.polygon?.length >= 3);
            mapButton.disabled = !hasMap;
            renderList();
            message.textContent = catalog.length ? '' : translate('territory_catalog_empty');
            if (hasMap && preferMap) showView(true);
        } catch (error) {
            if (current === version) message.textContent = translate('error_loading');
            console.error(error);
        }
    }

    function close() {
        version++;
        cancelAnimationFrame(frame);
        mapLocation?.stop();
        modal.classList.replace('flex', 'hidden');
    }

    async function claim(button) {
        const number = Number(button.dataset.claim);
        if (assigning.has(number)) return;
        const current = version;
        assigning.add(number);
        button.disabled = true;
        try {
            const result = await assign(number);
            if (result === 'claimed') {
                notify(translate('territory_claimed').replace('{number}', number), 'success');
                if (current === version) close();
            } else if (current === version) {
                notify(translate(`territory_${result}`), 'info');
                await open(!mapPane.hidden);
            }
        } catch (error) {
            console.error(error);
            if (current === version) notify(translate('error_network'), 'info');
        } finally {
            assigning.delete(number);
            button.disabled = false;
        }
    }

    mapButton.addEventListener('click', () => showView(true));
    listButton.addEventListener('click', () => showView(false));
    list.addEventListener('click', event => {
        const button = event.target.closest('button');
        if (button?.dataset.claim) claim(button);
        if (button?.dataset.onMap) showView(true, Number(button.dataset.onMap));
    });
    window.addEventListener('pagehide', () => mapLocation?.stop());
    return { open, close };
}
