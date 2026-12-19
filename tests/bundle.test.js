import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')

test('the bundle exposes display resources and inserts one root Host row', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.name, 'dsh-task-card')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.exports['./icon'], './icon.svg')
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
  assert.equal(pkg.engines.dsh, '>=0.2.2-rc.5 <0.3.0-0')

  const patch = read('cordis.patch.yml')
  assert.match(patch, /^- insert:/m)
  assert.match(patch, /id: task-card/)
  assert.match(patch, /name: dsh-task-card/)

  const en = JSON.parse(read('locale/en.json'))
  const zh = JSON.parse(read('locale/zh.json'))
  assert.equal(en.meta.title, 'Task card')
  assert.equal(zh.meta.title, '任务卡')
  assert.match(en.meta.description, /without an extra model call/)
  assert.match(zh.meta.description, /不额外调用模型/)
  assert.match(read('icon.svg'), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="36" height="36" viewBox="0 0 36 36"/)
  assert.ok(fs.existsSync(path.join(root, 'README.md')))
})
