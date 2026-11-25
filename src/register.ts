// Pure shift register logic, kept apart from the AudioWorkletProcessor so it
// can be tested without an audio thread, and with a predictable random source.

export const BITS = 16
export const MAX_LENGTH = BITS
// the outputs read the 8 newest bits, like the Turing Machine's DAC
export const READ_BITS = 8
export const MAX_INT = (1 << READ_BITS) - 1

const MASK = (1 << BITS) - 1
// a reset to random bits
const RANDOM = -1

const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi)

// A 16-bit register; bit 0 is the newest. On each clock the bits move up by
// one and a new bit 0 comes in: the bit leaving the loop (bit `length - 1`)
// comes back, or with probability `mutate` a random bit replaces it. So
// mutate 0 loops `length` steps forever, 1 is a new random bit every step.
export class ShiftRegister {
  private clockHigh = false
  // the knob starts at -1, random bits: what the constructor gives
  private resetValue = RANDOM
  register: number

  constructor(private random: () => number = Math.random, register?: number) {
    this.register = register === undefined ? this.randomBits() : register & MASK
  }

  private randomBits(): number {
    // two halves: one random() draw has more than 8 good bits, not 16 for sure
    return (Math.floor(this.random() * 256) << 8 | Math.floor(this.random() * 256)) & MASK
  }

  // the newest 8 bits as an integer, the newest one as the lowest bit:
  // shifting doubles the value, which gives the Turing Machine its climbing
  // and falling lines
  get int(): number {
    return this.register & MAX_INT
  }

  get float(): number {
    return this.int / MAX_INT
  }

  get bit(): boolean {
    return (this.register & 1) == 1
  }

  // Feed one sample. A change of `reset` loads its value (rounded, clamped
  // to 16 bits) into the register, or random bits if it's negative (any
  // negative value is the same: -1 to -2 is no change); mutate and length are
  // read on each clock
  // edge. Returns whether the clock is high: the gate output passes the clock
  // on 1 bits.
  tick(clock: number, reset: number, mutate: number, length: number): boolean {
    // NaN is no value, so no change
    if (!Number.isNaN(reset)) {
      const value = clamp(Math.round(reset), RANDOM, MASK)
      if (value != this.resetValue) {
        this.resetValue = value
        this.register = value == RANDOM ? this.randomBits() : value | 0
      }
    }

    const clockHigh = clock > 0.5
    if (clockHigh && !this.clockHigh) this.step(mutate, length)
    this.clockHigh = clockHigh

    return clockHigh
  }

  step(mutate: number, length: number) {
    // NaN is the default length; anything else is clamped (0 is 1, not 8)
    const n = Number.isNaN(length) ? 8 : clamp(Math.round(length), 1, MAX_LENGTH)
    const p = clamp(mutate || 0, 0, 1)

    const looped = (this.register >> (n - 1)) & 1
    // random() is in [0, 1): p 0 never mutates, p 1 always does
    const bit = p > 0 && this.random() < p ? (this.random() < 0.5 ? 1 : 0) : looped
    this.register = ((this.register << 1) | bit) & MASK
  }
}
