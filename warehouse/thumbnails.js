import { t } from './language.js';

export function setupThumbnails({ byId, getStore }) {
    const dialog = byId('picture-dialog');
    const enlarged = byId('picture-image');
    const pending = new Map();
    const covers = new Map();
    const observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            observer.unobserve(entry.target);
            const render = pending.get(entry.target);
            pending.delete(entry.target);
            render?.();
        }
    }, { rootMargin: '80px' });

    function open(src, name) {
        byId('picture-title').textContent = name || t('Фото товара');
        enlarged.src = src;
        dialog.showModal();
    }

    function invalidate(sku) {
        const cached = covers.get(sku);
        if (cached?.url) URL.revokeObjectURL(cached.url);
        covers.delete(sku);
    }

    function cover(sku) {
        let cached = covers.get(sku);
        if (!cached) {
            cached = {};
            covers.set(sku, cached);
            cached.loading = getStore().getCoverPhoto(sku).then(bytes => {
                if (!bytes || covers.get(sku) !== cached) return;
                cached.url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
                return cached.url;
            }).catch(() => {
                if (covers.get(sku) === cached) covers.delete(sku);
            });
        }
        return cached.loading;
    }

    function observe(button, item) {
        for (const element of pending.keys()) {
            if (element.isConnected) continue;
            observer.unobserve(element);
            pending.delete(element);
        }
        const container = button.parentElement;
        pending.set(container, async () => {
            const src = await cover(item.id);
            if (!src || !button.isConnected) return;
            const image = document.createElement('img');
            image.src = src;
            image.alt = '';
            button.replaceChildren(image);
            button.setAttribute('aria-label', t('Увеличить фото {name}', { name: item.name }));
            button.onclick = () => open(src, item.name);
            button.hidden = false;
        });
        observer.observe(container);
    }

    dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => enlarged.removeAttribute('src'));

    return {
        open, observe, invalidate,
        clear() {
            dialog.close();
            observer.disconnect();
            pending.clear();
            for (const sku of covers.keys()) invalidate(sku);
        }
    };
}
