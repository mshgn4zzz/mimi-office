export const STAFF_TIERS = [
  { title: 'Руководство', members: [
    ['mimi', 'Мими', 'Руководитель', 'lead'],
    ['nika', 'Ника', 'Тимлид разработки', 'dev-lead'],
    ['mira', 'Мира', 'QA', 'qa-lead'],
    ['nemi', 'Нэми', 'Антислоп-ревью', 'anti-slop'],
  ] },
  { title: 'Основная команда', members: [
    ['mina', 'Мина', 'Архитектура', 'architect'],
    ['momo', 'Момо', 'Разработка', 'developer'],
    ['mei', 'Мэй', 'Ревью', 'reviewer'],
    ['mia', 'Миа', 'Дизайн', 'designer'],
  ] },
  { title: 'Специалисты', members: [
    ['mika', 'Мика', 'E2E-тесты', 'e2e'],
    ['nana', 'Нана', 'Безопасность', 'security'],
    ['misa', 'Миса', 'Аналитика', 'analyst'],
    ['mila', 'Мила', 'Редактура', 'editor'],
    ['nomi', 'Номи', 'Разведка', 'scout'],
  ] },
]

export const STAFF = STAFF_TIERS.flatMap(tier => tier.members)
