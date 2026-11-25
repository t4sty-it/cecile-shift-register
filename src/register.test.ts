import { describe, expect, test } from 'bun:test'
import { MAX_INT, ShiftRegister } from './register'

// a seeded generator (mulberry32), for statistics that don't flake
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// a random source that plays back the given values, and counts its calls
function scripted(values: number[]) {
  let i = 0
  const random = () => {
    if (i >= values.length) throw new Error('random() called more than scripted')
    return values[i++]
  }
  return Object.assign(random, { calls: () => i })
}

// one clock pulse per step, returning the int after each
function run(r: ShiftRegister, steps: number, mutate: number, length: number) {
  const ints: number[] = []
  for (let s = 0; s < steps; s++) {
    r.tick(1, -1, mutate, length)
    ints.push(r.int)
    r.tick(0, -1, mutate, length)
  }
  return ints
}

const isPeriodic = (xs: number[], period: number) => xs.every((x, i) => i < period || x == xs[i - period])

describe('looping (mutate 0)', () => {
  test('a single bit walks up and comes back every length steps', () => {
    const r = new ShiftRegister(scripted([]), 0b1)
    expect(run(r, 12, 0, 4)).toEqual([2, 4, 8, 17, 34, 68, 136, 17, 34, 68, 136, 17])
  })

  test('repeats every length steps, for every length', () => {
    const random = seeded(1)
    for (let length = 1; length <= 16; length++) {
      for (let trial = 0; trial < 20; trial++) {
        const r = new ShiftRegister(random)
        // once the 8 bits read are all loop bits
        run(r, 16, 0, length)
        expect(isPeriodic(run(r, 64, 0, length), length)).toBe(true)
      }
    }
  })

  test('never draws a random number', () => {
    const random = scripted([])
    run(new ShiftRegister(random, 0xbeef), 100, 0, 8)
    expect(random.calls()).toBe(0)
  })

  test('changing the length mid-sequence starts a loop of the new length', () => {
    const r = new ShiftRegister(seeded(2))
    run(r, 20, 0, 8)
    run(r, 16, 0, 3)
    expect(isPeriodic(run(r, 30, 0, 3), 3)).toBe(true)
  })
})

describe('mutating', () => {
  test('mutate 1 brings in a random bit every step', () => {
    // each step: one draw for "mutate?", one for the bit (< 0.5 is a 1)
    const r = new ShiftRegister(scripted([0.9, 0.2, 0.9, 0.7, 0.0, 0.1]), 0)
    run(r, 3, 1, 8)
    expect(r.register & 0b111).toBe(0b101)
  })

  test('mutate x changes the looping bit with probability x / 2', () => {
    // a mutation draws a random bit, which is the looped one half the time
    for (const p of [0.1, 0.5, 0.9]) {
      const r = new ShiftRegister(seeded(3))
      let changed = 0
      const steps = 20000
      for (let s = 0; s < steps; s++) {
        const looped = (r.register >> 7) & 1
        r.step(p, 8)
        if ((r.register & 1) != looped) changed++
      }
      expect(Math.abs(changed / steps - p / 2)).toBeLessThan(0.015)
    }
  })

  test('mutate 1 is uniform: every int shows up', () => {
    const r = new ShiftRegister(seeded(4))
    const seen = new Set(run(r, 20000, 1, 16))
    expect(seen.size).toBe(MAX_INT + 1)
  })
})

describe('outputs', () => {
  test('float is the int scaled to 0..1', () => {
    const r = new ShiftRegister(seeded(5))
    for (let s = 0; s < 500; s++) {
      r.step(0.5, 16)
      expect(Number.isInteger(r.int)).toBe(true)
      expect(r.int).toBeGreaterThanOrEqual(0)
      expect(r.int).toBeLessThanOrEqual(255)
      expect(r.float).toBe(r.int / 255)
    }
    expect(new ShiftRegister(scripted([]), 0xff).float).toBe(1)
    expect(new ShiftRegister(scripted([]), 0xff00).float).toBe(0)
  })

  test('bit is the newest bit', () => {
    const r = new ShiftRegister(scripted([]), 0b1000)
    const bits = []
    for (let s = 0; s < 8; s++) {
      r.step(0, 4)
      bits.push(r.bit ? 1 : 0)
    }
    // bit 3 is the one leaving a loop of 4, so it's back first
    expect(bits).toEqual([1, 0, 0, 0, 1, 0, 0, 0])
  })
})

describe('clock and reset', () => {
  test('steps on rising edges only', () => {
    const r = new ShiftRegister(scripted([]), 0b1)
    expect(r.tick(1, -1, 0, 4)).toBe(true)
    r.tick(1, -1, 0, 4)
    r.tick(0.6, -1, 0, 4)
    expect(r.int).toBe(2)
    expect(r.tick(0.4, -1, 0, 4)).toBe(false)
    r.tick(1, -1, 0, 4)
    expect(r.int).toBe(4)
  })

  test('a change of reset loads its value, without random draws', () => {
    const random = scripted([])
    const r = new ShiftRegister(random, 0b1)
    // -1 is where the knob starts: no change
    r.tick(0, -1, 0, 8)
    expect(r.register).toBe(0b1)
    r.tick(0, 42, 0, 8)
    expect(r.register).toBe(42)
    // the same value again leaves the register to evolve
    r.tick(1, 42, 0, 8)
    r.tick(0, 42, 0, 8)
    expect(r.register).toBe(84)
    r.tick(0, 7, 0, 8)
    expect(r.register).toBe(7)
    // back to 0 is a change too
    r.tick(0, 0, 0, 8)
    expect(r.register).toBe(0)
    expect(random.calls()).toBe(0)
  })

  test('reset rounds and clamps to 16 bits, and ignores NaN', () => {
    const r = new ShiftRegister(scripted([]), 0b1)
    r.tick(0, 41.6, 0, 8)
    expect(r.register).toBe(42)
    r.tick(0, NaN, 0, 8)
    expect(r.register).toBe(42)
    r.tick(0, 1e6, 0, 8)
    expect(r.register).toBe(0xffff)
  })

  test('a negative reset loads random bits, once until it changes', () => {
    const random = scripted([0.5, 0.25, 0.75, 0])
    const r = new ShiftRegister(random, 0b1)
    r.tick(0, 3, 0, 8)
    r.tick(0, -1, 0, 8)
    expect(r.register).toBe((128 << 8) | 64)
    // every negative value is the same: no new draw
    r.tick(0, -5.7, 0, 8)
    r.tick(0, -1, 0, 8)
    expect(random.calls()).toBe(2)
    // to another value and back: new random bits
    r.tick(0, 0, 0, 8)
    expect(r.register).toBe(0)
    r.tick(0, -2, 0, 8)
    expect(r.register).toBe(192 << 8)
    // -0.4 rounds to 0, not negative
    r.tick(0, -0.4, 0, 8)
    expect(r.register).toBe(0)
  })

  test('reset and clock on the same sample: reset first, then the step', () => {
    const r = new ShiftRegister(scripted([]), 0xffff)
    r.tick(1, 1, 0, 1)
    // reset gives 0x0001, then length 1 loops bit 0 back in
    expect(r.register).toBe(0b11)
  })

  test('clamps and rounds params', () => {
    const at = (mutate: number, length: number) => {
      const r = new ShiftRegister(scripted([]), 0b1)
      return run(r, 4, mutate, length)
    }
    // NaN length is the default 8; out of range lengths clamp to 1..16
    expect(at(0, NaN)).toEqual([2, 4, 8, 16])
    expect(at(0, 0)).toEqual([3, 7, 15, 31])
    expect(at(0, -3)).toEqual([3, 7, 15, 31])
    expect(at(0, 1.6)).toEqual([2, 5, 10, 21])
    expect(at(0, 100)).toEqual([2, 4, 8, 16])
    // NaN and negative mutate never mutate (no random draws scripted)
    expect(at(NaN, 4)).toEqual([2, 4, 8, 17])
    expect(at(-1, 4)).toEqual([2, 4, 8, 17])
  })

  test('mutate above 1 always mutates', () => {
    const r = new ShiftRegister(scripted([0.99, 0.0]), 0)
    r.step(5, 8)
    expect(r.register).toBe(1)
  })
})
