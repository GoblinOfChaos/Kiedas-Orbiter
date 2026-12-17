import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'build-wiki-blueprints-research.mjs')

async function makeTemp(prefix) {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix))
}

function makeBlueprintsFixture({ fillers = 120 } = {}) {
  const blueprints = {
    'Acceltra Prime': {
      Credits: 15000, Name: 'Acceltra Prime Blueprint', Result: 'Acceltra Prime', Rush: 50, Time: 43200,
      Parts: [
        { Count: 1, Name: 'Barrel', Type: 'PrimePart' },
        { Count: 1, Name: 'Receiver', Type: 'PrimePart' },
        { Count: 1, Name: 'Stock', Type: 'PrimePart' },
        { Count: 10, Name: 'Orokin Cell', Type: 'Resource' },
      ],
    },
    'Ack & Brunt': {
      BPCost: 15000, Credits: 65000, MarketCost: 150, Name: 'Ack & Brunt Blueprint', Rush: 35, Time: 86400,
      Parts: [{ Count: 5, Name: 'Detonite Injector', Type: 'Resource' }],
    },
    Lato: { Name: 'Lato Blueprint' },
    'Wrong Name Key': { Name: 'Wrong Name Key Blueprint', Result: 'Totally Different Weapon', Parts: [{ Count: 2, Name: 'Gallium', Type: 'Resource' }] },
  }
  for (let i = 0; i < fillers; i++) {
    blueprints[`Filler Weapon ${i}`] = {
      Credits: 1000 + i, Name: `Filler Weapon ${i} Blueprint`, Time: 43200,
      Parts: [{ Count: 1, Name: `Filler Part ${i}`, Type: 'Resource' }],
    }
  }
  return {
    _attribution: { source: 'Warframe Wiki' },
    Blueprints: blueprints,
    Suits: {
      Brysko: { Credits: 25000, MarketCost: 0, Name: 'Brysko Blueprint', Parts: [{ Count: 1, Name: 'Neuroptics', Type: 'Item' }, { Count: 1, Name: 'Chassis', Type: 'Item' }, { Count: 1, Name: 'Systems', Type: 'Item' }, { Count: 10, Name: 'Chimeric Distillate', Type: 'Resource' }], ProductCategory: 'Suits', Result: 'Brysko', Rush: 50, Time: 259200 },
      'Brysko Chassis': { Credits: 15000, Name: 'Brysko Chassis Blueprint', Parts: [{ Count: 80, Name: 'Hydraulystic Fluid', Type: 'Resource' }, { Count: 40, Name: 'Lastbloom Signet', Type: 'Resource' }], ProductCategory: 'Suits', Result: 'Brysko Chassis', Rush: 25, Time: 43200 },
      'Ack & Brunt': { Name: 'Duplicate Blueprint', Parts: [] },
    },
  }
}

function makeResearchFixture({ fillers = 120 } = {}) {
  const research = {
    Name: 'Name',
    Acrid: {
      Affinity: 3000, Credits: 7500, Lab: 'Bash', Prereq: 'Torid', Time: 259200,
      Resources: [
        { Count: 10, Name: 'Mutagen Sample' },
        { Count: 150, Name: 'Ferrite' },
        { Name: 'No Count Given' },
        { Count: 1, Name: '   ' },
      ],
    },
  }
  for (let i = 0; i < fillers; i++) {
    research[`Filler Research ${i}`] = {
      Credits: 5000 + i, Lab: 'Corpus', Time: 86400,
      Resources: [{ Count: 2, Name: `Filler Resource ${i}` }],
    }
  }
  return {
    Labs: {
      Bash: { Faction: 'Ventkids', Name: "Ventkids' Bash Lab" },
      Corpus: { Faction: 'Corpus', Name: 'Energy Lab' },
    },
    Research: research,
  }
}

function setupRoot() {
  const root = makeTempSync('wiki-bp-root-')
  const moduleDir = path.join(root, 'wiki_xml_export', 'module-json')
  fs.mkdirSync(moduleDir, { recursive: true })
  return { root, moduleDir }
}

function makeTempSync(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function writeInputs(root, blueprintsData, researchData) {
  const moduleDir = path.join(root, 'wiki_xml_export', 'module-json')
  if (blueprintsData !== undefined) {
    fs.writeFileSync(path.join(moduleDir, 'Module_Blueprints_data.json'),
      typeof blueprintsData === 'string' ? blueprintsData : JSON.stringify(blueprintsData))
  }
  if (researchData !== undefined) {
    fs.writeFileSync(path.join(moduleDir, 'Module_Research_data.json'),
      typeof researchData === 'string' ? researchData : JSON.stringify(researchData))
  }
}

function runScript({ root, outDir, extraEnv = {} } = {}) {
  const env = { ...process.env, ...extraEnv }
  if (root !== undefined) env.WIKI_ROOT = root
  else delete env.WIKI_ROOT
  if (outDir !== undefined) env.OUT_DIR = outDir
  else delete env.OUT_DIR
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT], { env, cwd: outDir || process.cwd(), encoding: 'utf8' })
    return { ok: true, stdout }
  } catch (err) {
    return { ok: false, status: err.status, stdout: String(err.stdout || ''), stderr: String(err.stderr || '') }
  }
}

function readOut(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

test('blueprints: Acceltra Prime kept under its KEY, key-vs-Result difference kept, Lato skipped', () => {
  const { root } = setupRoot()
  writeInputs(root, makeBlueprintsFixture(), makeResearchFixture())
  const outDir = makeTempSync('wiki-bp-out-')
  const res = runScript({ root, outDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)

  const blueprints = readOut(path.join(outDir, 'wiki-blueprints-acquisition.json'))
  assert.ok('Acceltra Prime' in blueprints, 'Acceltra Prime key missing')
  assert.equal(blueprints['Acceltra Prime'].name, 'Acceltra Prime Blueprint')
  assert.equal(blueprints['Acceltra Prime'].parts.length, 4, 'parts: ' + JSON.stringify(blueprints['Acceltra Prime'].parts))
  assert.ok(blueprints['Acceltra Prime'].parts.some(p => p.name === 'Stock'), 'Stock part missing')

  assert.ok('Wrong Name Key' in blueprints, 'entry must be stored under its wiki KEY')
  assert.ok(!('Totally Different Weapon' in blueprints), 'must not be stored under its Result field')
  assert.equal(blueprints['Wrong Name Key'].parts[0].name, 'Gallium')

  assert.ok(!('Lato' in blueprints), 'entry without Parts must be skipped')
})

test('Suits recipes are included, existing entries survive, and Blueprints wins clashes', () => {
  const { root } = setupRoot()
  writeInputs(root, makeBlueprintsFixture(), makeResearchFixture())
  const outDir = makeTempSync('wiki-bp-out-')
  fs.writeFileSync(path.join(outDir, 'wiki-blueprints-acquisition.json'), JSON.stringify({ 'Old entry': { name: 'Old entry' } }))
  const res = runScript({ root, outDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)
  const blueprints = readOut(path.join(outDir, 'wiki-blueprints-acquisition.json'))
  assert.ok(blueprints.Brysko, 'Brysko missing')
  assert.equal(blueprints.Brysko.parts.length, 4)
  assert.deepEqual(blueprints.Brysko.parts[3], { name: 'Chimeric Distillate', count: 10, type: 'Resource' })
  assert.equal(blueprints['Brysko Chassis'].parts.length, 2)
  assert.deepEqual(blueprints['Brysko Chassis'].parts[0], { name: 'Hydraulystic Fluid', count: 80, type: 'Resource' })
  assert.deepEqual(blueprints['Brysko Chassis'].parts[1], { name: 'Lastbloom Signet', count: 40, type: 'Resource' })
  assert.equal(blueprints['Old entry'].name, 'Old entry')
  assert.equal(blueprints['Ack & Brunt'].name, 'Ack & Brunt Blueprint')
  assert.match(res.stdout, /clashes: 1/)
})

test('blueprints: field values and part shape', () => {
  const { root } = setupRoot()
  writeInputs(root, makeBlueprintsFixture(), makeResearchFixture())
  const outDir = makeTempSync('wiki-bp-out-')
  const res = runScript({ root, outDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)

  const blueprints = readOut(path.join(outDir, 'wiki-blueprints-acquisition.json'))
  assert.equal(blueprints['Ack & Brunt'].blueprintCost, 15000)
  assert.equal(blueprints['Acceltra Prime'].blueprintCost, null)
  assert.equal(blueprints['Acceltra Prime'].buildCost, 15000)
  assert.equal(blueprints['Acceltra Prime'].marketCost, null)
  assert.equal(blueprints['Acceltra Prime'].rushCost, 50)
  assert.equal(blueprints['Acceltra Prime'].buildTime, 43200)
  for (const part of blueprints['Acceltra Prime'].parts) {
    assert.deepEqual(Object.keys(part).sort(), ['count', 'name', 'type'], 'part keys: ' + JSON.stringify(part))
  }
  assert.deepEqual(blueprints['Acceltra Prime'].parts[3], { name: 'Orokin Cell', count: 10, type: 'Resource' })
})

test('research: lab name from Labs, stray Name entry skipped, resources shape', () => {
  const { root } = setupRoot()
  writeInputs(root, makeBlueprintsFixture(), makeResearchFixture())
  const outDir = makeTempSync('wiki-bp-out-')
  const res = runScript({ root, outDir })
  assert.equal(res.ok, true, res.stdout + res.stderr)

  const research = readOut(path.join(outDir, 'wiki-research-acquisition.json'))
  assert.ok(!('Name' in research), 'stray non-object entry must be skipped')
  assert.ok('Acrid' in research, 'Acrid missing')
  const acrid = research.Acrid
  assert.equal(acrid.lab, "Ventkids' Bash Lab")
  assert.equal(acrid.credits, 7500)
  assert.equal(acrid.time, 259200)
  assert.equal(acrid.affinity, 3000)
  assert.equal(acrid.prereq, 'Torid')
  assert.equal(acrid.resources.length, 3, 'resources: ' + JSON.stringify(acrid.resources))
  assert.deepEqual(acrid.resources[0], { name: 'Mutagen Sample', count: 10 })
  assert.deepEqual(acrid.resources[1], { name: 'Ferrite', count: 150 })
  assert.deepEqual(acrid.resources[2], { name: 'No Count Given', count: 1 })
  assert.deepEqual(Object.keys(acrid), ['lab', 'credits', 'time', 'affinity', 'prereq', 'resources'])
  const filler = research['Filler Research 0']
  assert.equal(filler.lab, 'Energy Lab')
})

test('running twice gives byte-identical files', () => {
  const { root } = setupRoot()
  writeInputs(root, makeBlueprintsFixture(), makeResearchFixture())
  const outDir = makeTempSync('wiki-bp-out-')
  const first = runScript({ root, outDir })
  assert.equal(first.ok, true, first.stdout + first.stderr)
  const beforeBp = fs.readFileSync(path.join(outDir, 'wiki-blueprints-acquisition.json'))
  const beforeRes = fs.readFileSync(path.join(outDir, 'wiki-research-acquisition.json'))
  const second = runScript({ root, outDir })
  assert.equal(second.ok, true, second.stdout + second.stderr)
  assert.equal(Buffer.compare(fs.readFileSync(path.join(outDir, 'wiki-blueprints-acquisition.json')), beforeBp), 0)
  assert.equal(Buffer.compare(fs.readFileSync(path.join(outDir, 'wiki-research-acquisition.json')), beforeRes), 0)
})

test('failures: too few entries, missing input, invalid JSON each exit 1, print one sentence, leave outputs untouched', () => {
  const cases = [
    {
      name: 'too few blueprints',
      setup: root => writeInputs(root, makeBlueprintsFixture({ fillers: 5 }), makeResearchFixture()),
    },
    {
      name: 'too few research entries',
      setup: root => writeInputs(root, makeBlueprintsFixture(), makeResearchFixture({ fillers: 5 })),
    },
    {
      name: 'missing research input file',
      setup: root => writeInputs(root, makeBlueprintsFixture(), undefined),
    },
    {
      name: 'invalid JSON in blueprints input',
      setup: root => writeInputs(root, '{not json', makeResearchFixture()),
    },
    {
      name: 'no blueprints section',
      setup: root => writeInputs(root, { _attribution: {} }, makeResearchFixture()),
    },
  ]

  for (const testCase of cases) {
    const { root } = setupRoot()
    testCase.setup(root)
    const outDir = makeTempSync('wiki-bp-out-')
    const sentinelBp = '{"sentinel":"blueprints"}\n'
    const sentinelRes = '{"sentinel":"research"}\n'
    fs.writeFileSync(path.join(outDir, 'wiki-blueprints-acquisition.json'), sentinelBp)
    fs.writeFileSync(path.join(outDir, 'wiki-research-acquisition.json'), sentinelRes)

    const res = runScript({ root, outDir })
    assert.equal(res.ok, false, `${testCase.name}: should have failed`)
    assert.equal(res.status, 1, `${testCase.name}: exit status`)
    const lines = res.stdout.trim().split('\n').filter(l => l.trim())
    assert.equal(lines.length, 1, `${testCase.name}: expected one plain line, got: ${res.stdout}`)
    assert.equal(fs.readFileSync(path.join(outDir, 'wiki-blueprints-acquisition.json'), 'utf8'), sentinelBp,
      `${testCase.name}: blueprints output was touched`)
    assert.equal(fs.readFileSync(path.join(outDir, 'wiki-research-acquisition.json'), 'utf8'), sentinelRes,
      `${testCase.name}: research output was touched`)
    assert.equal(fs.existsSync(path.join(outDir, 'wiki-blueprints-acquisition.json.tmp')), false,
      `${testCase.name}: temp file left behind`)
  }
})

test('missing WIKI_ROOT exits 1 with one plain sentence', () => {
  const res = runScript({ root: undefined, outDir: makeTempSync('wiki-bp-out-') })
  assert.equal(res.ok, false)
  assert.equal(res.status, 1)
  const lines = res.stdout.trim().split('\n').filter(l => l.trim())
  assert.equal(lines.length, 1, res.stdout)
})

test('default output folder is src-tauri/data/assets/data under the current folder', () => {
  const { root } = setupRoot()
  writeInputs(root, makeBlueprintsFixture(), makeResearchFixture())
  const fakeApp = makeTempSync('wiki-bp-app-')
  const env = { ...process.env, WIKI_ROOT: root }
  delete env.OUT_DIR
  const stdout = execFileSync(process.execPath, [SCRIPT], { env, cwd: fakeApp, encoding: 'utf8' })
  assert.match(stdout, /Blueprints: \d+, research entries: \d+\./)
  assert.ok(fs.existsSync(path.join(fakeApp, 'src-tauri', 'data', 'assets', 'data', 'wiki-blueprints-acquisition.json')))
  assert.ok(fs.existsSync(path.join(fakeApp, 'src-tauri', 'data', 'assets', 'data', 'wiki-research-acquisition.json')))
})
