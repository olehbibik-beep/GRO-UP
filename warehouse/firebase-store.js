import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js';
import {
    GoogleAuthProvider, browserSessionPersistence, getAuth, onAuthStateChanged,
    setPersistence, signInWithPopup, signOut
} from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js';
import {
    Bytes, collection, doc, getDocsFromServer, getFirestore, limit, onSnapshot, orderBy, query,
    runTransaction, serverTimestamp, startAfter, where
} from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js';
import { calculateStock } from './stock.js';

export async function connectWarehouse(config) {
    const app = initializeApp(config, 'five-surf-warehouse');
    const auth = getAuth(app);
    const db = getFirestore(app);
    const items = collection(db, 'products');
    const movements = collection(db, 'movements');
    const edits = collection(db, 'productEdits');
    const photos = collection(db, 'photoRefs');
    const historySources = { movements, catalog: edits, photos };
    let photoCache;
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await setPersistence(auth, browserSessionPersistence);

    function watchDocuments(reference, receive, fail) {
        return onSnapshot(reference, { includeMetadataChanges: true }, snapshot => {
            if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
            receive(snapshot.docs.map(record => ({ ...record.data(), id: record.id })));
        }, fail);
    }

    async function readPages(reference, filters) {
        const pageSize = 100;
        const records = [];
        let last;
        do {
            const constraints = [...filters, limit(pageSize)];
            if (last) constraints.push(startAfter(last));
            const page = await getDocsFromServer(query(reference, ...constraints));
            for (const record of page.docs) records.push({ ...record.data(), id: record.id });
            last = page.size === pageSize ? page.docs.at(-1) : null;
        } while (last);
        return records;
    }

    function currentActor() {
        const actor = auth.currentUser?.email;
        if (!actor) throw new Error('Войдите на склад ещё раз.');
        return actor;
    }

    function detailsMatch(before, after) {
        return before?.name === after.name && before.unit === after.unit
            && before.minimum === after.minimum && (before.shelf || '') === after.shelf;
    }

    async function readPhotos(sku) {
        const records = await readPages(photos, sku ? [where('sku', '==', sku)] : []);
        return records.map(photo => ({
            ...photo, signature: photo.signature.toUint8Array(), thumbnail: photo.thumbnail.toUint8Array()
        }));
    }

    function photoData({ model, signature, thumbnail }, sku, actor) {
        return {
            sku, model, actor, createdAt: serverTimestamp(),
            signature: Bytes.fromUint8Array(signature),
            thumbnail: Bytes.fromUint8Array(thumbnail)
        };
    }

    return {
        signIn: () => signInWithPopup(auth, provider),
        signOut: () => signOut(auth),
        watchUser: receive => onAuthStateChanged(auth, user => {
            photoCache = undefined;
            receive(user);
        }),
        watchMember(user, receive, fail) {
            if (!user.emailVerified || !user.email) {
                receive(false);
                return () => {};
            }
            return onSnapshot(doc(db, 'members', user.email.toLowerCase()), { includeMetadataChanges: true }, snapshot => {
                if (!snapshot.metadata.fromCache) {
                    const active = snapshot.data()?.active === true;
                    if (!active) photoCache = undefined;
                    receive(active);
                }
            }, fail);
        },
        watchItems: (receive, fail) => watchDocuments(items, receive, fail),
        watchReceipts: (receive, fail) => watchDocuments(
            query(movements, where('direction', '==', 'in'), orderBy('createdAt', 'desc'), limit(6)), receive, fail
        ),
        watchHistory(kind, count, cursor, receive, fail) {
            const constraints = [orderBy('createdAt', 'desc'), limit(count + 1)];
            if (cursor) constraints.push(startAfter(cursor));
            return onSnapshot(query(historySources[kind], ...constraints), { includeMetadataChanges: true }, snapshot => {
                if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
                const page = snapshot.docs.slice(0, count);
                receive(page.map(record => record.data()), snapshot.size > count ? page.at(-1) : null);
            }, fail);
        },
        reportMovements({ start, end }) {
            return readPages(movements, [where('createdAt', '>=', start), where('createdAt', '<', end), orderBy('createdAt')]);
        },
        async getPhotos(sku) {
            if (sku) return readPhotos(sku);
            if (!photoCache || photoCache.expires < Date.now()) {
                photoCache = { expires: Date.now() + 60_000, request: readPhotos() };
            }
            const cached = photoCache;
            try {
                return await cached.request;
            } catch (error) {
                if (photoCache === cached) photoCache = undefined;
                throw error;
            }
        },
        async getCoverPhoto(sku) {
            const snapshot = await getDocsFromServer(query(photos, where('sku', '==', sku), limit(1)));
            return snapshot.docs[0]?.data().thumbnail.toUint8Array();
        },
        async addPhoto({ id, sku, model, signature, thumbnail }) {
            const actor = currentActor();
            const reference = doc(photos, id);
            await runTransaction(db, async transaction => {
                const photo = await transaction.get(reference);
                if (photo.exists()) {
                    if (photo.data().actor === actor && photo.data().sku === sku) return;
                    throw new Error('Откройте форму добавления фото ещё раз.');
                }
                transaction.set(reference, photoData({ model, signature, thumbnail }, sku, actor));
            });
            photoCache = undefined;
        },
        async saveItem({ id, sku, name, unit, minimum, shelf }, editing, revision, referencePhotos = []) {
            const actor = currentActor();
            const itemRef = doc(items, sku);
            const editRef = doc(edits, id);
            const after = { name, unit, minimum, shelf };
            await runTransaction(db, async transaction => {
                const saved = await transaction.get(editRef);
                if (saved.exists()) {
                    const edit = saved.data();
                    if (edit.sku === sku && edit.actor === actor && detailsMatch(edit.after, after)) return;
                    throw new Error('Это изменение уже сохранено. Откройте карточку товара ещё раз.');
                }
                const item = await transaction.get(itemRef);
                let before = null;
                if (editing) {
                    if (!item.exists()) throw new Error('Товар больше недоступен.');
                    const current = item.data();
                    if (detailsMatch(current, after)) return;
                    if ((current.lastEdit || '') !== revision) throw new Error('Карточку изменили. Закройте её и откройте заново.');
                    before = { name: current.name, unit: current.unit, minimum: current.minimum, shelf: current.shelf || '' };
                    transaction.update(itemRef, { name, minimum, shelf, lastEdit: id });
                } else {
                    if (item.exists()) throw new Error('Товар с таким артикулом уже есть.');
                    transaction.set(itemRef, { ...after, stock: 0, lastMovement: '', lastEdit: id });
                    referencePhotos.forEach((photo, index) => {
                        const photoId = index === 0 ? id : `${id}-${index}`;
                        transaction.set(doc(photos, photoId), photoData(photo, sku, actor));
                    });
                }
                transaction.set(editRef, { sku, actor, createdAt: serverTimestamp(), before, after });
            });
            if (referencePhotos.length) photoCache = undefined;
        },
        move({ sku, id, direction, amount, note }) {
            const itemRef = doc(items, sku);
            const movementRef = doc(movements, id);
            const actor = currentActor();
            return runTransaction(db, async transaction => {
                const existing = await transaction.get(movementRef);
                if (existing.exists()) {
                    const movement = existing.data();
                    if (movement.sku === sku && movement.actor === actor &&
                        movement.direction === direction && movement.amount === amount && movement.note === note) return;
                    throw new Error('Эта операция уже сохранена. Откройте новую форму.');
                }
                const item = await transaction.get(itemRef);
                if (!item.exists()) throw new Error('Товар больше недоступен.');
                const { name, unit, stock } = item.data();
                const stockAfter = calculateStock(stock, direction, amount);
                transaction.update(itemRef, { stock: stockAfter, lastMovement: id });
                transaction.set(movementRef, {
                    sku, name, unit, amount, direction, note, stockAfter,
                    actor,
                    createdAt: serverTimestamp()
                });
            });
        }
    };
}
