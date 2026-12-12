import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js';
import {
    GoogleAuthProvider, browserSessionPersistence, getAuth, onAuthStateChanged,
    setPersistence, signInWithPopup, signOut
} from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js';
import {
    collection, doc, getFirestore, limit, onSnapshot, orderBy, query,
    runTransaction, serverTimestamp, startAfter
} from 'https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js';
import { calculateStock } from './stock.js';

export async function connectWarehouse(config) {
    const app = initializeApp(config, 'five-surf-warehouse');
    const auth = getAuth(app);
    const db = getFirestore(app);
    const items = collection(db, 'products');
    const movements = collection(db, 'movements');
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await setPersistence(auth, browserSessionPersistence);

    function watchDocuments(reference, receive, fail) {
        return onSnapshot(reference, { includeMetadataChanges: true }, snapshot => {
            if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
            receive(snapshot.docs.map(record => ({ ...record.data(), id: record.id })));
        }, fail);
    }

    return {
        signIn: () => signInWithPopup(auth, provider),
        signOut: () => signOut(auth),
        watchUser: receive => onAuthStateChanged(auth, receive),
        watchMember(user, receive, fail) {
            if (!user.emailVerified || !user.email) {
                receive(false);
                return () => {};
            }
            return onSnapshot(doc(db, 'members', user.email.toLowerCase()), { includeMetadataChanges: true }, snapshot => {
                if (!snapshot.metadata.fromCache) receive(snapshot.data()?.active === true);
            }, fail);
        },
        watchItems: (receive, fail) => watchDocuments(items, receive, fail),
        watchHistory(count, cursor, receive, fail) {
            const constraints = [orderBy('createdAt', 'desc'), limit(count + 1)];
            if (cursor) constraints.push(startAfter(cursor));
            return onSnapshot(query(movements, ...constraints), { includeMetadataChanges: true }, snapshot => {
                if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
                const page = snapshot.docs.slice(0, count);
                receive(page.map(record => record.data()), snapshot.size > count ? page.at(-1) : null);
            }, fail);
        },
        saveItem({ sku, name, unit, minimum }, editing) {
            const itemRef = doc(items, sku);
            return runTransaction(db, async transaction => {
                const item = await transaction.get(itemRef);
                if (editing) {
                    if (!item.exists()) throw new Error('Товар больше недоступен.');
                    transaction.update(itemRef, { name, minimum });
                    return;
                }
                if (item.exists()) throw new Error('Товар с таким артикулом уже есть.');
                transaction.set(itemRef, { name, unit, minimum, stock: 0, lastMovement: '' });
            });
        },
        move({ sku, id, direction, amount, note }) {
            const itemRef = doc(items, sku);
            const movementRef = doc(movements, id);
            const user = auth.currentUser;
            if (!user?.email) throw new Error('Войдите на склад ещё раз.');
            return runTransaction(db, async transaction => {
                const existing = await transaction.get(movementRef);
                if (existing.exists()) {
                    const movement = existing.data();
                    if (movement.sku === sku && movement.actor === user.email &&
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
                    actor: user.email,
                    createdAt: serverTimestamp()
                });
            });
        }
    };
}
