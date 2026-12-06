export function addTerritoryBasemap(map, button, translate) {
    const normal = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);
    let aerial;

    button.addEventListener('click', () => {
        aerial ||= L.tileLayer('https://ags.cuzk.gov.cz/arcgis1/rest/services/ORTOFOTO_WM/MapServer/tile/{z}/{y}/{x}', {
            maxZoom: 19,
            attribution: '&copy; <a href="https://ags.cuzk.gov.cz/arcgis1/rest/services/ORTOFOTO_WM/MapServer">ČÚZK</a>'
        });
        const showAerial = !map.hasLayer(aerial);
        if (showAerial) {
            normal.remove();
            aerial.addTo(map);
        } else {
            aerial.remove();
            normal.addTo(map);
        }
        button.textContent = translate(showAerial ? 'territory_street_view' : 'territory_aerial_view');
        button.setAttribute('aria-pressed', String(showAerial));
    });
}
