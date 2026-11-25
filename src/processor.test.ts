import { beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Runs the built bundle the way Cécile does: as plain source (no imports or
// exports), in a scope that provides AudioWorkletProcessor and
// registerProcessor. Generic checks first; add the module's own below.

type Processor = {
  process(i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>): boolean
  onParam?(name: string, value: string): void
}
type Param = { name: string, type: string, dataType: string, value?: number | string }

const root = join(import.meta.dir, '..')
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).cecile as {
  processor: string, main: string, params: Param[]
}
const signals = (type: string) => manifest.params.filter(p => p.type == type && p.dataType == 'signal')
const numbers = manifest.params.filter(p => p.dataType == 'number')

let Ctor: new () => Processor
let name = ''

beforeAll(async () => {
  await Bun.$`bun run build`.cwd(root).quiet()
  const source = readFileSync(join(root, manifest.main), 'utf8')
  expect(source).not.toMatch(/^\s*(import|export)\b/m)
  new Function('AudioWorkletProcessor', 'registerProcessor', source)(
    class {},
    (n: string, C: typeof Ctor) => { name = n; Ctor = C },
  )
})

const BLOCK = 128

// one block: `inputs` by inlet index, padded with zeros; stereo outputs
function block(inputs: number[][] = []) {
  const pad = (xs: number[] = []) => Float32Array.from({ length: BLOCK }, (_, i) => xs[i] ?? 0)
  return {
    inputs: signals('input').map((_, k) => [pad(inputs[k])]),
    outputs: signals('output').map(() => [new Float32Array(BLOCK), new Float32Array(BLOCK)]),
  }
}

// the manifest's defaults, or the given values, as k-rate params
const params = (values: Record<string, number> = {}) => Object.fromEntries(
  numbers.map(p => [p.name, Float32Array.of(values[p.name] ?? Number(p.value ?? 0))]))

test('registers under the manifest name', () => {
  expect(name).toBe(manifest.processor)
})

test('runs with nothing connected', () => {
  const p = new Ctor()
  const outputs = signals('output').map(() => [new Float32Array(BLOCK)])
  expect(p.process(signals('input').map(() => []), outputs, params())).toBe(true)
  expect(outputs.every(o => o[0].every(Number.isFinite))).toBe(true)
})

test('writes every channel the same, and finite values', () => {
  const p = new Ctor()
  const { inputs, outputs } = block(signals('input').map(() => Array.from({ length: BLOCK }, (_, i) => Math.sin(i / 8))))
  p.process(inputs, outputs, params())
  for (const [left, right] of outputs) {
    expect(Array.from(right)).toEqual(Array.from(left))
    expect(left.every(Number.isFinite)).toBe(true)
  }
})

test('survives edge values of its params', () => {
  for (const v of [0, -1, 1e6, NaN]) {
    const p = new Ctor()
    const { inputs, outputs } = block()
    expect(p.process(inputs, outputs, params(Object.fromEntries(numbers.map(n => [n.name, v]))))).toBe(true)
  }
})

// module-specific tests: drive `process` over a few blocks and check outputs

// a clock pulse every 16 samples, high for 4, over `blocks` blocks; collects
// each output's channel 0 sample by sample
function drive(p: Processor, blocks: number, values: Record<string, number>) {
  const out = { float: [] as number[], int: [] as number[], gate: [] as number[], bit: [] as number[], clock: [] as number[] }
  for (let b = 0; b < blocks; b++) {
    const clock = Array.from({ length: BLOCK }, (_, i) => ((b * BLOCK + i) % 16 < 4 ? 1 : 0))
    const { inputs, outputs } = block([clock])
    expect(p.process(inputs, outputs, params(values))).toBe(true)
    out.float.push(...outputs[0][0])
    out.int.push(...outputs[1][0])
    out.gate.push(...outputs[3][0])
    out.bit.push(...outputs[2][0])
    out.clock.push(...clock)
  }
  return out
}

// the value right after each clock edge
const perStep = (xs: number[]) => xs.filter((_, t) => t % 16 == 0)

test('holds its value between clock edges, and loops with mutate 0', () => {
  const { float, int } = drive(new Ctor(), 16, { mutate: 0, length: 5 })
  float.forEach((x, t) => { if (t % 16 != 0) expect(x).toBe(float[t - 1]) })
  int.forEach((x, t) => expect(x).toBe(Math.round(float[t] * 255)))
  // 128 steps: after 8 warm-up steps, a loop of 5
  const steps = perStep(int).slice(8)
  steps.forEach((x, s) => { if (s >= 5) expect(x).toBe(steps[s - 5]) })
})

test('the gate passes the clock on 1 bits', () => {
  const { int, gate, clock } = drive(new Ctor(), 8, { mutate: 0.5, length: 16 })
  gate.forEach((g, t) => expect(g).toBe(clock[t] && int[t] % 2 == 1 ? 1 : 0))
  // half the steps have a 1 bit, give or take: not all silent, not all on
  const ons = perStep(gate).filter(Boolean).length
  expect(ons).toBeGreaterThan(10)
  expect(ons).toBeLessThan(54)
})

test('bit is the newest bit, held between clock edges', () => {
  const { int, bit, gate } = drive(new Ctor(), 8, { mutate: 0.5, length: 16 })
  bit.forEach((b, t) => expect(b).toBe(int[t] % 2))
  // held: high between pulses too, where the gate is low
  expect(bit.some((b, t) => b == 1 && gate[t] == 0)).toBe(true)
})

test('mutate 1 wanders', () => {
  const real = Math.random
  let seed = 7
  Math.random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
  try {
    const { int } = drive(new Ctor(), 16, { mutate: 1, length: 8 })
    expect(new Set(perStep(int)).size).toBeGreaterThan(50)
  } finally {
    Math.random = real
  }
})

test('a change of reset loads its value, at audio rate', () => {
  // no clock: only the reset changes the value, at samples 50 and 100
  const p = new Ctor()
  const outputs = [0, 1, 2, 3].map(() => [new Float32Array(BLOCK)])
  const reset = Float32Array.from({ length: BLOCK }, (_, i) => (i < 50 ? 0 : i < 100 ? 0x1234 : 7))
  p.process([[]], outputs, { ...params({ mutate: 0 }), reset })
  const ints = Array.from(outputs[1][0])
  expect(ints.slice(0, 50).every(x => x == ints[0])).toBe(true)
  expect(ints.slice(50, 100).every(x => x == 0x34)).toBe(true)
  expect(ints.slice(100).every(x => x == 7)).toBe(true)
})
