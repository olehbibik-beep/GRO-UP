export function createTerritoryLocation(map, button, status, translate) {
    const label = button.querySelector('span');
    const geolocation = navigator.geolocation;
    let territoryBounds;
    let watchId = null;
    let requestId = 0;
    let marker;
    let accuracyCircle;

    function updateButton(active) {
        button.setAttribute('aria-pressed', String(active));
        label.textContent = translate(active ? 'territory_hide_location' : 'territory_my_location');
    }

    function showStatus(message) {
        if (status.textContent === message) return;
        status.textContent = message;
        map.invalidateSize({ pan: false });
    }

    function stop(message = '') {
        requestId++;
        if (watchId !== null) geolocation.clearWatch(watchId);
        watchId = null;
        marker?.remove();
        accuracyCircle?.remove();
        marker = null;
        accuracyCircle = null;
        updateButton(false);
        showStatus(message);
    }

    button.addEventListener('click', () => {
        if (watchId !== null) {
            stop();
            return;
        }
        if (!geolocation) {
            showStatus(translate('territory_location_unsupported'));
            return;
        }

        const currentRequest = ++requestId;
        updateButton(true);
        showStatus(translate('territory_location_loading'));
        watchId = geolocation.watchPosition(({ coords }) => {
            if (currentRequest !== requestId) return;
            const point = L.latLng(coords.latitude, coords.longitude);
            const accuracy = Math.round(coords.accuracy);
            showStatus(translate('territory_location_accuracy').replace('{meters}', accuracy));

            if (!marker) {
                accuracyCircle = L.circle(point, {
                    radius: accuracy, color: '#0284c7', weight: 1, fillOpacity: 0.13, interactive: false
                }).addTo(map);
                marker = L.circleMarker(point, {
                    radius: 7, color: '#fff', weight: 2, fillColor: '#0284c7', fillOpacity: 1, interactive: false
                }).addTo(map);
                const bounds = L.latLngBounds(territoryBounds.getSouthWest(), territoryBounds.getNorthEast());
                map.fitBounds(bounds.extend(point), { padding: [24, 24], maxZoom: 18, animate: false });
            } else {
                marker.setLatLng(point);
                accuracyCircle.setLatLng(point).setRadius(accuracy);
            }
        }, error => {
            if (currentRequest !== requestId) return;
            if (error.code === 1) {
                stop(translate('territory_location_denied'));
            } else if (marker) {
                showStatus(translate('territory_location_stale'));
            } else {
                stop(translate(error.code === 3 ? 'territory_location_timeout' : 'territory_location_unavailable'));
            }
        }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 });
    });

    return {
        stop,
        setBounds(bounds) {
            stop();
            territoryBounds = bounds;
        }
    };
}
