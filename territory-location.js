export function createTerritoryLocation(map, button, status, translate, recenterButton) {
    const label = button.querySelector('span');
    const geolocation = navigator.geolocation;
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
        if (recenterButton) recenterButton.hidden = true;
        updateButton(false);
        showStatus(message);
    }

    function recenter() {
        if (!accuracyCircle) return;
        map.closePopup();
        map.fitBounds(accuracyCircle.getBounds(), { padding: [40, 40], maxZoom: 17, animate: false });
    }

    recenterButton?.addEventListener('click', recenter);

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
                    radius: Math.max(accuracy, 5), color: '#0284c7', weight: 1.5, fillOpacity: 0.17, interactive: false
                }).addTo(map);
                marker = L.circleMarker(point, {
                    radius: 9, color: '#fff', weight: 3, fillColor: '#0284c7', fillOpacity: 1, interactive: false
                }).addTo(map);
                if (recenterButton) recenterButton.hidden = false;
                recenter();
            } else {
                marker.setLatLng(point);
                accuracyCircle.setLatLng(point).setRadius(Math.max(accuracy, 5));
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

    return { stop, setBounds() { stop(); } };
}
