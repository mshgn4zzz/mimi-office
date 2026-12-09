import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { bundledPanel } from '../mimi-office/server/visuals.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

test('installs models and reasoning by role while preserving customized profiles', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'mimi-install-'))
  const codexHome = join(scratch, 'codex-home')
  const agents = join(codexHome, 'agents')
  const binaries = join(scratch, 'bin')
  const leaderProfile = join(codexHome, 'mimi-office.config.toml')
  mkdirSync(agents, { recursive: true })
  mkdirSync(binaries)
  writeFileSync(join(binaries, 'codex'), '#!/bin/sh\nexit 0\n', { mode: 0o700 })
  const originalDeveloper = 'name = "office-momo"\ndescription = "Разработка"\ndeveloper_instructions = "Реализуй одну задачу из брифа. Правь только свои файлы. Проверь свой дифф и прогони назначенные проверки. Соблюдай указания пользователя и правила репозитория. Сдай ведущему вывод, изменённые файлы, проверки и блокеры. Не запускай подагентов сам."\n'
  const customReviewer = 'name = "office-mei"\ndescription = "Моё ревью"\ndeveloper_instructions = "Личные правила"\n'
  const previousScout = String.raw`name = "office-nomi"
description = "Разведка проекта"
model = "gpt-6-luna"
model_reasoning_effort = "low"
developer_instructions = "Найди Мими нужный участок, конкретный факт или рабочий пример. Работай в режиме чтения. Соблюдай правила пользователя и проекта. Выполняй только назначенную часть. Сдавай результат Мими. Веди работу самостоятельно в своей роли. Делегирование и итоговый ответ пользователю ведёт Мими.\n\n# Разведка проекта в офисе Мими\n\n- Начинай с конкретного вопроса. Найди фактическую точку входа, вызовы и обычный тест или пример.\n- Отличай выполнение штатного сценария от мёртвого кода, заглушки или тестовой реализации.\n- Верни только сведения, нужные для продолжения, и ссылки на файлы или источники. Если точку входа восстановить не удалось, укажи недостающее звено."

[skills]
include_instructions = false
`
  writeFileSync(join(agents, 'office-momo.toml'), originalDeveloper)
  writeFileSync(join(agents, 'office-mei.toml'), customReviewer)
  writeFileSync(join(agents, 'office-nomi.toml'), previousScout)
  writeFileSync(leaderProfile, 'model_reasoning_effort = "xhigh"\n')
  function install() {
    const result = spawnSync(process.execPath, ['install.mjs'], {
      cwd: root, encoding: 'utf8',
      env: { ...process.env, CODEX_HOME: codexHome, PATH: binaries + ':' + process.env.PATH },
    })
    assert.equal(result.status, 0, result.stderr)
  }
  try {
    install()
    const published = JSON.parse(readFileSync(join(codexHome, 'mimi-office', 'visuals.json'), 'utf8'))
    assert.deepEqual(published, bundledPanel())
    const developer = readFileSync(join(agents, 'office-momo.toml'), 'utf8')
    const tester = readFileSync(join(agents, 'office-mira.toml'), 'utf8')
    assert.equal(readdirSync(agents).length, 12)
    const reviewer = readFileSync(join(agents, 'office-nemi.toml'), 'utf8')
    assert.match(reviewer, /Не редактируй проект/)
    assert.match(reviewer, /ANTI_SLOP: PASS/)
    assert.doesNotMatch(developer, /ANTI_SLOP: PASS/)
    assert.match(developer, /Разработка в офисе Мими/)
    assert.doesNotMatch(developer, /Проверка задачи в офисе Мими/)
    assert.match(tester, /Проверка задачи в офисе Мими/)
    assert.match(developer, /include_instructions = false/)
    assert.equal(readFileSync(join(agents, 'office-mei.toml'), 'utf8'), customReviewer)
    for (const [model, effort, members] of [
      ['gpt-6.2-sol', 'xhigh', ['mia']],
      ['gpt-6.2-sol', 'high', ['mira', 'nemi', 'nika', 'mina', 'nana', 'misa']],
      ['gpt-6.2-sol', 'medium', ['momo']],
      ['gpt-6.1-terra', 'medium', ['mila']],
      ['gpt-6-luna', 'medium', ['mika']],
      ['gpt-6-luna', 'low', ['nomi']],
    ]) {
      for (const member of members) {
        const installed = readFileSync(join(agents, 'office-' + member + '.toml'), 'utf8')
        assert.ok(installed.split('\n').includes('model = "' + model + '"'), member)
        assert.match(installed, new RegExp('^model_reasoning_effort = "' + effort + '"$', 'm'), member)
        assert.match(installed, /Обращайся напрямую к коллегам/, member)
      }
    }
    const designer = readFileSync(join(agents, 'office-mia.toml'), 'utf8')
    for (const section of ['UI-дизайн', 'Визуальный антислоп', 'Генерация и правка изображений']) {
      assert.ok(designer.includes('## ' + section), section)
    }
    assert.match(designer, /imagegen/)
    assert.notEqual(readFileSync(join(agents, 'office-nomi.toml'), 'utf8'), previousScout)
    assert.equal(readFileSync(leaderProfile, 'utf8'), 'model = "gpt-6.2-sol"\nmodel_reasoning_effort = "xhigh"\n')
    writeFileSync(leaderProfile, 'model_reasoning_effort = "high"\n')
    install()
    assert.equal(readFileSync(join(agents, 'office-momo.toml'), 'utf8'), developer)
    assert.equal(readFileSync(join(agents, 'office-mira.toml'), 'utf8'), tester)
    assert.equal(readFileSync(leaderProfile, 'utf8'), 'model_reasoning_effort = "high"\n')
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})
