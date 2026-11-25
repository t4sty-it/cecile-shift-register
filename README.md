# shift-register

A random looping sequencer for Cécile, in the spirit of Music Thing Modular's Turing Machine:
a 16-bit shift register that moves one step on every clock pulse. The bit leaving the loop
comes back in, so with `mutate` at 0 the sequence repeats every `length` steps. Raise
`mutate` and new random bits slip in: a little, and the loop slowly evolves; all the way,
and every step is random. Find a melody you like, then turn `mutate` down to keep it.

```
#import @t4sty/cecile-shift-register as turing
clock @bpm=240 > turing @mutate=0.05 @length=8 > gain:range @gain=24 > quantizer @scale=pentatonic > mtof > frequency{ oscillator @frequency=0 > gain:vca @gain=0 > out
$turing }gate > ahr @release=0.1 > gain{ $gain:vca
```

The first line plays the register as notes: `output` (0 to 1) spread over two octaves,
quantized to a pentatonic scale. The second plays a note on the steps whose newest bit is 1.

## How it works

On every rising edge of the clock (crossing 0.5) each bit moves up one place, and a new bit
comes in at the bottom. It's the bit at position `length - 1`, the one leaving the loop, or,
with probability `mutate`, a random bit instead (which is the same bit half the time). The
outputs read the 8 newest bits, the newest as the lowest: each step roughly doubles the
value, giving the Turing Machine its rising and falling lines. They hold their value until
the next clock.

## Inlets

| Name | What it does |
|------|--------------|
| `input` | The clock. Every rising edge moves the register one step. |
| `reset` | Whenever it changes, the register is loaded with it: 0 to 65535 (rounded), bit 0 the newest, or new random bits if it's negative. Setting it again to the same value does nothing, change it to restart (every negative value counts as the same, -1). It starts at -1, random bits, so any value set at start loads at once. Same sample as a clock edge: the reset comes first, then the step. |
| `mutate` | Chance of a random bit on each step, from 0 (the loop never changes) to 1 (every bit random). |
| `length` | Length of the loop, 1 to 16 steps. |

`reset`, `mutate` and `length` can be patched as well as turned; `mutate` and `length` are read on each clock edge.
`length` is rounded, and out-of-range values clamped.

## Outlets

| Name | What it is |
|------|------------|
| `output` | The 8 newest bits as a number from 0 to 1 (`int / 255`). |
| `int` | The same bits as an integer, 0 to 255. |
| `bit` | The newest bit, 0 or 1, held until the next clock: a gate for the whole step. |
| `gate` | The clock, let through while the newest bit is 1: a rhythm from the same sequence. |

## Development

```
bun install
bun run dev       # rebuilds on change and serves the module on localhost, from port 5174
bun test          # the register, and the built processor run as Cécile runs it
bun run build     # src/ → dist/processor.js, the single file Cécile loads
npm publish --access public   # typechecks, tests and builds first
```

With `bun run dev` running, `#import http://localhost:5174 as turing` in Cécile loads the
local build; run the import again after a change to reload it. If 5174 is taken, e.g. by
another module's dev server, it picks the next free port and prints the `#import` to use
(`PORT=…` forces one).
