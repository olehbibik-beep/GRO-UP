export const DISCUSSION_CATEGORY = 'ЧТО БЫ ВЫ СКАЗАЛИ?';

const taskTypes = [
    { key: 'reading', ru: 'Чтение Библии', cs: 'Čtení Bible' },
    { key: 'conv', ru: 'Начинайте разговор', cs: 'Zahájení rozhovoru' },
    { key: 'int', ru: 'Развивайте интерес', cs: 'Rozvíjení zájmu' },
    { key: 'disc', ru: 'Подготавливайте учеников', cs: 'Činění učedníků' },
    { key: 'bel', ru: 'Объясняйте свои взгляды', cs: 'Vysvětlování své víry' },
    { key: 'talk', ru: 'Речь', cs: 'Proslov' },
    { key: 'discussion', ru: 'Что бы вы сказали?', cs: 'Co byste řekli?' }
];

const taskTypesByTitle = new Map(taskTypes.flatMap(type => [
    [type.ru.toUpperCase(), type],
    [type.cs.toUpperCase(), type]
]));
taskTypesByTitle.set('ČIŇTE UČEDNÍKY', taskTypesByTitle.get('ПОДГОТАВЛИВАЙТЕ УЧЕНИКОВ'));

export function getSchoolTaskType(category) {
    return typeof category === 'string' ? taskTypesByTitle.get(category.trim().toUpperCase()) : undefined;
}

export function getSchoolTaskTitle(category, lang) {
    return getSchoolTaskType(category)?.[lang === 'cs' ? 'cs' : 'ru'] || category || '';
}

export function getDiscussionFormat(lang) {
    return lang === 'cs' ? '(5 min.) Rozbor.' : '(5 мин.) Обсуждение.';
}

export function localDateKey(date) {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
}

export function schoolArchiveCutoff(date) {
    const cutoff = new Date(date.getFullYear(), date.getMonth() - 2, 0);
    cutoff.setDate(Math.min(cutoff.getDate(), date.getDate()));
    return localDateKey(cutoff);
}
