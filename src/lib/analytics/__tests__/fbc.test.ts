import { describe, expect, it } from "vitest"
import {
  FBC_MAX_CLICK_AGE_MS,
  buildFbc,
  fbclidFromFbc,
  readFbclid,
  resolveClickTime,
} from "../fbc"

describe("readFbclid", () => {
  it("lee el fbclid con o sin signo de interrogación", () => {
    expect(readFbclid("?fbclid=IwAR2xYz_abc-123")).toBe("IwAR2xYz_abc-123")
    expect(readFbclid("utm_source=meta&fbclid=IwAR2xYz_abc-123")).toBe("IwAR2xYz_abc-123")
  })

  it("descarta lo que no tiene forma de fbclid", () => {
    expect(readFbclid("")).toBeNull()
    expect(readFbclid("?fbclid=")).toBeNull()
    expect(readFbclid("?fbclid=corto")).toBeNull()
    expect(readFbclid("?fbclid=IwAR.con.puntos")).toBeNull()
    expect(readFbclid(`?fbclid=${"a".repeat(501)}`)).toBeNull()
  })
})

describe("resolveClickTime", () => {
  const now = 1_800_000_000_000

  it("acepta un instante pasado dentro de los 7 días", () => {
    expect(resolveClickTime(now - 60_000, now)).toBe(now - 60_000)
    expect(resolveClickTime(now - FBC_MAX_CLICK_AGE_MS, now)).toBe(now - FBC_MAX_CLICK_AGE_MS)
  })

  it("cae a ahora con un instante ausente, futuro o demasiado viejo", () => {
    expect(resolveClickTime(null, now)).toBe(now)
    expect(resolveClickTime(undefined, now)).toBe(now)
    expect(resolveClickTime(Number.NaN, now)).toBe(now)
    expect(resolveClickTime(now + 1, now)).toBe(now)
    expect(resolveClickTime(now - FBC_MAX_CLICK_AGE_MS - 1, now)).toBe(now)
  })
})

describe("buildFbc / fbclidFromFbc", () => {
  it("arma el formato de Meta y lo desarma", () => {
    const fbc = buildFbc("IwAR2xYz_abc-123", 1_800_000_000_000)

    expect(fbc).toBe("fb.1.1800000000000.IwAR2xYz_abc-123")
    expect(fbclidFromFbc(fbc)).toBe("IwAR2xYz_abc-123")
  })

  it("no inventa un fbclid de un valor que no es fbc", () => {
    expect(fbclidFromFbc(null)).toBeNull()
    expect(fbclidFromFbc("fb.1.123")).toBeNull()
  })
})
