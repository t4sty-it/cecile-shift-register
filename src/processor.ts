import { ShiftRegister } from './register'

// Inputs: 0 clock, 1 reset. Outputs: 0 the register as 0..1, 1 the register
// as 0..255, 2 the newest bit, held until the next clock, 3 the clock on 1
// bits (see the `cecile` field of package.json).
// The parameter descriptors come from the manifest: Cécile declares them.
class ShiftRegisterProcessor extends AudioWorkletProcessor {
  private register = new ShiftRegister()

  process(inputs: Float32Array[][], outputs: Float32Array[][], parameters: Record<string, Float32Array>): boolean {
    const clock = inputs[0]?.[0]
    const reset = inputs[1]?.[0]
    const [float, int, bit, gate] = outputs
    const { mutate, length } = parameters
    const samples = float?.[0]?.length ?? 128
    const r = this.register

    for (let i = 0; i < samples; i++) {
      const high = r.tick(
        clock?.[i] ?? 0,
        reset?.[i] ?? 0,
        mutate.length > 1 ? mutate[i] : mutate[0],
        length.length > 1 ? length[i] : length[0],
      )

      write(float, i, r.float)
      write(int, i, r.int)
      write(gate, i, high && r.bit ? 1 : 0)
      write(bit, i, r.bit ? 1 : 0)
    }

    return true
  }
}

function write(output: Float32Array[] | undefined, i: number, value: number) {
  if (!output) return
  for (let ch = 0; ch < output.length; ch++) output[ch][i] = value
}

registerProcessor('shift-register', ShiftRegisterProcessor)
