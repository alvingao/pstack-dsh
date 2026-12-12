/**
 * Run `fn` with process.env overrides. A value of `undefined` deletes the
 * variable. Every touched variable is restored afterwards.
 */
export async function withEnv(overrides, fn) {
  const saved = new Map()
  for (const [name, value] of Object.entries(overrides)) saved.set(name, process.env[name])
  try {
    for (const [name, value] of Object.entries(overrides)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    return await fn()
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}
