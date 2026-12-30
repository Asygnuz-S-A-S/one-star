import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { POST_ALLOWED_ASSISTANT_PATHS } from "../assistant-auth.service"

const ROOT = path.resolve(process.cwd(), "src/app/api/assistant")

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return routeFiles(full)
    return name === "route.ts" ? [full] : []
  })
}

function apiPath(file: string): string {
  const rel = path.relative(ROOT, path.dirname(file)).split(path.sep).join("/")
  return rel ? `/api/assistant/${rel}` : "/api/assistant"
}

describe("rutas de /api/assistant", () => {
  it("toda ruta que exporta POST está permitida en POST_ALLOWED_ASSISTANT_PATHS (si no, responde 405 siempre)", () => {
    const conPost = routeFiles(ROOT).filter((f) =>
      /export\s+(async\s+)?function\s+POST\b/.test(readFileSync(f, "utf8"))
    )
    expect(conPost.length).toBeGreaterThan(0)
    const sinPermiso = conPost.map(apiPath).filter((p) => !POST_ALLOWED_ASSISTANT_PATHS.has(p))
    expect(sinPermiso).toEqual([])
  })
})
