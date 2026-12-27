import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import {
  CloudflareAdapter,
  folderSlug,
  isPrivateIp,
  loadSharp,
  MAX_UPLOAD_BYTES,
  type HostLookup,
  type SharpFactory,
} from "../cloudflare.adapter"

const BASE = "https://fotos-onestar.fotos-onestar.workers.dev"
/** DNS simulado: todo resuelve a una IP pública (sin salir a internet en las pruebas). */
const publicLookup: HostLookup = async () => [{ address: "93.184.216.34", family: 4 }]
const KEY_RE = /^u\/[a-z0-9-]{1,40}\/[a-z0-9-]{8,80}\.(webp|jpg|jpeg|png|gif|avif|mp4|webm|mov|pdf)$/

function dataUri(mime: string, bytes: Buffer | string = "contenido"): string {
  return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`
}

function okResponse(key = "u/productos/aaaaaaaaaaaaaaaaaaaaaaaa.webp") {
  return new Response(JSON.stringify({ key, url: `${BASE}/${key}` }), { status: 201, headers: { "Content-Type": "application/json" } })
}

/** sharp simulado: registra las operaciones y devuelve bytes "convertidos". */
function fakeSharp(meta: { format?: string; width?: number; height?: number } = { format: "jpeg", width: 4000, height: 3000 }) {
  const calls: string[] = []
  const factory = vi.fn((() => {
    const pipeline = {
      rotate: () => (calls.push("rotate"), pipeline),
      resize: (opts: unknown) => (calls.push(`resize:${JSON.stringify(opts)}`), pipeline),
      webp: (opts: { quality: number }) => (calls.push(`webp:${opts.quality}`), pipeline),
      metadata: async () => meta,
      toBuffer: async () => Buffer.from("webp-convertido"),
    }
    return pipeline
  }) as unknown as SharpFactory)
  return { factory, calls }
}

describe("CloudflareAdapter", () => {
  beforeEach(() => {
    vi.stubEnv("FOTOS_BASE_URL", `${BASE}/`)
    vi.stubEnv("FOTOS_UPLOAD_SECRET", "secreto-de-prueba")
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it("exige FOTOS_BASE_URL y FOTOS_UPLOAD_SECRET, y que la base sea https", () => {
    vi.stubEnv("FOTOS_UPLOAD_SECRET", "")
    expect(() => new CloudflareAdapter()).toThrow(/FOTOS_BASE_URL, FOTOS_UPLOAD_SECRET/)
    vi.stubEnv("FOTOS_UPLOAD_SECRET", "x")
    vi.stubEnv("FOTOS_BASE_URL", "http://fotos.com")
    expect(() => new CloudflareAdapter()).toThrow(/https/)
    vi.stubEnv("FOTOS_BASE_URL", "no-es-url")
    expect(() => new CloudflareAdapter()).toThrow(/no es una URL/)
    vi.stubEnv("FOTOS_BASE_URL", "http://localhost:8787")
    expect(() => new CloudflareAdapter()).not.toThrow()
  })

  it("convierte JPG a WebP (máx. 2400 px) y lo sube con PUT, la clave y el secreto", async () => {
    const fetchMock = vi.fn(async () => okResponse())
    const { factory, calls } = fakeSharp()
    const adapter = new CloudflareAdapter({ fetch: fetchMock as unknown as typeof fetch, sharp: factory, randomName: () => "abc123def456abc123def456" })

    const result = await adapter.uploadImage(dataUri("image/jpeg", "jpg-original"), { folder: "one-star/productos" })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`${BASE}/u/productos/abc123def456abc123def456.webp`)
    expect(url.slice(BASE.length + 1)).toMatch(KEY_RE)
    expect(init.method).toBe("PUT")
    expect(init.headers).toMatchObject({ Authorization: "Bearer secreto-de-prueba", "Content-Type": "image/webp" })
    expect(Buffer.from(init.body as Uint8Array).toString()).toBe("webp-convertido")
    expect(calls).toEqual(["rotate", 'resize:{"width":2400,"height":2400,"fit":"inside","withoutEnlargement":true}', "webp:85"])
    expect(result).toEqual({ url: `${BASE}/u/productos/aaaaaaaaaaaaaaaaaaaaaaaa.webp`, publicId: "u/productos/abc123def456abc123def456.webp" })
  })

  it("un WebP que ya cabe en 2400 px se sube tal cual (no se recomprime)", async () => {
    const fetchMock = vi.fn(async () => okResponse())
    const { factory, calls } = fakeSharp({ format: "webp", width: 1600, height: 1200 })
    const adapter = new CloudflareAdapter({ fetch: fetchMock as unknown as typeof fetch, sharp: factory })
    await adapter.uploadImage(dataUri("image/webp", "webp-original"))
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(Buffer.from(init.body as Uint8Array).toString()).toBe("webp-original")
    expect(calls).toEqual([])
  })

  it("sin sharp sube el original con su extensión", async () => {
    const fetchMock = vi.fn(async () => okResponse())
    const adapter = new CloudflareAdapter({ fetch: fetchMock as unknown as typeof fetch, sharp: null, randomName: () => "abcdefgh12345678" })
    await adapter.uploadImage(dataUri("image/png", "png-original"), { folder: "one-star/marcas" })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`${BASE}/u/marcas/abcdefgh12345678.png`)
    expect(init.headers).toMatchObject({ "Content-Type": "image/png" })
    expect(Buffer.from(init.body as Uint8Array).toString()).toBe("png-original")
  })

  it("si sharp falla con la foto, sube el original; si es HEIC sin conversión, avisa que la exporten", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const fetchMock = vi.fn(async () => okResponse())
    const broken = vi.fn(() => {
      throw new Error("formato raro")
    }) as unknown as SharpFactory
    const adapter = new CloudflareAdapter({ fetch: fetchMock as unknown as typeof fetch, sharp: broken })
    await adapter.uploadImage(dataUri("image/jpeg"))
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toMatch(/\.jpg$/)
    await expect(adapter.uploadImage(dataUri("image/heic"))).rejects.toThrow(/JPG o PNG/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("PDF, video y GIF pasan sin convertir", async () => {
    const fetchMock = vi.fn(async () => okResponse())
    const { factory } = fakeSharp()
    const adapter = new CloudflareAdapter({ fetch: fetchMock as unknown as typeof fetch, sharp: factory, randomName: () => "abcdefgh12345678" })
    await adapter.uploadImage(dataUri("application/pdf", "%PDF"), { folder: "one-star/legal" })
    await adapter.uploadImage(dataUri("video/mp4"), { folder: "one-star/productos" })
    await adapter.uploadImage(dataUri("video/quicktime"))
    await adapter.uploadImage(dataUri("image/gif"))
    const urls = fetchMock.mock.calls.map((c) => (c as unknown as [string])[0])
    expect(urls).toEqual([
      `${BASE}/u/legal/abcdefgh12345678.pdf`,
      `${BASE}/u/productos/abcdefgh12345678.mp4`,
      `${BASE}/u/productos/abcdefgh12345678.mov`,
      `${BASE}/u/productos/abcdefgh12345678.gif`,
    ])
    expect(factory).not.toHaveBeenCalled()
  })

  it("rechaza tipos no soportados, archivos vacíos o de más de 30 MB sin llamar al Worker", async () => {
    const fetchMock = vi.fn(async () => okResponse())
    const adapter = new CloudflareAdapter({ fetch: fetchMock as unknown as typeof fetch, sharp: null })
    await expect(adapter.uploadImage(dataUri("image/svg+xml", "<svg/>"))).rejects.toThrow(/no soportado/)
    await expect(adapter.uploadImage(dataUri("image/jpeg", ""))).rejects.toThrow(/vacío/)
    await expect(adapter.uploadImage(dataUri("video/mp4", Buffer.alloc(MAX_UPLOAD_BYTES + 1)))).rejects.toThrow(/30 MB/)
    await expect(adapter.uploadImage("data:image/jpeg,sin-base64")).rejects.toThrow(/base64/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("traduce las respuestas de error del Worker", async () => {
    const respond = (status: number, body = "") => vi.fn(async () => new Response(body, { status }))
    const make = (fetchImpl: ReturnType<typeof respond>) => new CloudflareAdapter({ fetch: fetchImpl as unknown as typeof fetch, sharp: null })
    await expect(make(respond(401)).uploadImage(dataUri("image/jpeg"))).rejects.toThrow(/FOTOS_UPLOAD_SECRET/)
    await expect(make(respond(413)).uploadImage(dataUri("image/jpeg"))).rejects.toThrow(/30 MB/)
    await expect(make(respond(400, "clave inválida")).uploadImage(dataUri("image/jpeg"))).rejects.toThrow(/clave inválida/)
    await expect(make(respond(500)).uploadImage(dataUri("image/jpeg"))).rejects.toThrow(/HTTP 500/)
    const offline = vi.fn(async () => {
      throw new TypeError("fetch failed")
    })
    await expect(make(offline as never).uploadImage(dataUri("image/jpeg"))).rejects.toThrow(/conexión/)
  })

  it("si el Worker no devuelve una URL de su host, arma la URL con la clave", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ url: "https://otro.com/x.webp" }), { status: 201 }))
    const adapter = new CloudflareAdapter({ fetch: fetchMock as unknown as typeof fetch, sharp: null, randomName: () => "abcdefgh12345678" })
    const result = await adapter.uploadImage(dataUri("image/jpeg"))
    expect(result.url).toBe(`${BASE}/u/productos/abcdefgh12345678.jpg`)
  })

  it("descarga URLs https públicas (subir_imagen del MCP) y deduce el tipo por la extensión", async () => {
    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (init?.method === "PUT") return okResponse()
      return new Response(Buffer.from("foto-remota"), { status: 200, headers: { "Content-Type": "application/octet-stream" } })
    })
    const adapter = new CloudflareAdapter({ fetch: fetchMock as unknown as typeof fetch, sharp: null, randomName: () => "abcdefgh12345678", lookup: publicLookup })
    await adapter.uploadImage("https://ejemplo.com/fotos/tenis.png", { folder: "one-star/productos" })
    const put = fetchMock.mock.calls[1] as unknown as [string, RequestInit]
    expect(put[0]).toBe(`${BASE}/u/productos/abcdefgh12345678.png`)
    expect(put[1].headers).toMatchObject({ "Content-Type": "image/png" })
  })

  it("no descarga de http, de la red local ni archivos remotos grandes o con error", async () => {
    const fetchMock = vi.fn(async () => new Response("x", { status: 200, headers: { "Content-Type": "image/jpeg" } }))
    const adapter = new CloudflareAdapter({ fetch: fetchMock as unknown as typeof fetch, sharp: null, lookup: publicLookup })
    await expect(adapter.uploadImage("http://ejemplo.com/a.jpg")).rejects.toThrow(/https públicas/)
    await expect(adapter.uploadImage("https://localhost/a.jpg")).rejects.toThrow(/https públicas/)
    await expect(adapter.uploadImage("https://192.168.1.10/a.jpg")).rejects.toThrow(/https públicas/)
    await expect(adapter.uploadImage("https://8.8.8.8/a.jpg")).rejects.toThrow(/https públicas/)
    await expect(adapter.uploadImage("https://[::1]/a.jpg")).rejects.toThrow(/https públicas/)
    await expect(adapter.uploadImage("https://db/a.jpg")).rejects.toThrow(/https públicas/)
    await expect(adapter.uploadImage("https://ejemplo.com:5432/a.jpg")).rejects.toThrow(/https públicas/)
    await expect(adapter.uploadImage("nada")).rejects.toThrow(/no es válida/)
    expect(fetchMock).not.toHaveBeenCalled()

    const opts = { sharp: null, lookup: publicLookup }
    const big = vi.fn(async () => new Response("x", { status: 200, headers: { "Content-Length": String(MAX_UPLOAD_BYTES + 1), "Content-Type": "image/jpeg" } }))
    await expect(new CloudflareAdapter({ fetch: big as never, ...opts }).uploadImage("https://ejemplo.com/a.jpg")).rejects.toThrow(/30 MB/)
    const missing = vi.fn(async () => new Response("", { status: 404 }))
    await expect(new CloudflareAdapter({ fetch: missing as never, ...opts }).uploadImage("https://ejemplo.com/a.jpg")).rejects.toThrow(/HTTP 404/)
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed")
    })
    await expect(new CloudflareAdapter({ fetch: down as never, ...opts }).uploadImage("https://ejemplo.com/a.jpg")).rejects.toThrow(/descargar/)
  })

  it("no descarga un dominio que resuelve a la red interna (SSRF por DNS)", async () => {
    const fetchMock = vi.fn(async () => new Response("x", { status: 200, headers: { "Content-Type": "image/jpeg" } }))
    for (const address of ["127.0.0.1", "10.0.0.5", "169.254.169.254", "172.18.0.2", "::1", "fd00::1", "::ffff:192.168.0.1"]) {
      const lookup: HostLookup = async () => [{ address: "93.184.216.34", family: 4 }, { address, family: address.includes(":") ? 6 : 4 }]
      const adapter = new CloudflareAdapter({ fetch: fetchMock as unknown as typeof fetch, sharp: null, lookup })
      await expect(adapter.uploadImage("https://trampa.ejemplo.com/a.jpg")).rejects.toThrow(/https públicas/)
    }
    const noResuelve: HostLookup = async () => {
      throw new Error("ENOTFOUND")
    }
    await expect(new CloudflareAdapter({ fetch: fetchMock as never, sharp: null, lookup: noResuelve }).uploadImage("https://no-existe.ejemplo.com/a.jpg")).rejects.toThrow(/descargar/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("sigue redirecciones validando cada destino y corta las que van a la red interna", async () => {
    const lookup: HostLookup = async (host) => [{ address: host === "interno.ejemplo.com" ? "10.0.0.7" : "93.184.216.34", family: 4 }]
    const redirige = (to: string) => new Response(null, { status: 302, headers: { Location: to } })

    const aInterno = vi.fn(async () => redirige("https://interno.ejemplo.com/secreto.jpg"))
    await expect(new CloudflareAdapter({ fetch: aInterno as never, sharp: null, lookup }).uploadImage("https://cdn.ejemplo.com/a.jpg")).rejects.toThrow(/https públicas/)
    expect(aInterno).toHaveBeenCalledTimes(1)

    const aHttp = vi.fn(async () => redirige("http://cdn.ejemplo.com/a.jpg"))
    await expect(new CloudflareAdapter({ fetch: aHttp as never, sharp: null, lookup }).uploadImage("https://cdn.ejemplo.com/a.jpg")).rejects.toThrow(/https públicas/)

    const bucle = vi.fn(async () => redirige("/otra.jpg"))
    await expect(new CloudflareAdapter({ fetch: bucle as never, sharp: null, lookup }).uploadImage("https://cdn.ejemplo.com/a.jpg")).rejects.toThrow(/demasiadas veces/)

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (init?.method === "PUT") return okResponse()
      const href = String(input)
      if (href.endsWith("/a.jpg")) return redirige("/fotos/final.jpg")
      return new Response(Buffer.from("foto"), { status: 200, headers: { "Content-Type": "image/jpeg" } })
    })
    await new CloudflareAdapter({ fetch: fetchMock as unknown as typeof fetch, sharp: null, lookup }).uploadImage("https://cdn.ejemplo.com/a.jpg")
    expect(String(fetchMock.mock.calls[1][0])).toBe("https://cdn.ejemplo.com/fotos/final.jpg")
    expect((fetchMock.mock.calls[0][1] as RequestInit).redirect).toBe("manual")
  })
})

describe("isPrivateIp", () => {
  it("marca como internas las IP locales, reservadas y de metadatos; deja pasar las públicas", () => {
    for (const ip of ["0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.31.255.255", "192.168.1.1", "198.18.0.1", "224.0.0.1", "::", "::1", "fc00::1", "fe80::1", "ff02::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "no-es-ip"]) {
      expect(isPrivateIp(ip)).toBe(true)
    }
    for (const ip of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "2606:4700::6810:84e5", "::ffff:8.8.8.8"]) {
      expect(isPrivateIp(ip)).toBe(false)
    }
  })
})

describe("folderSlug", () => {
  it("toma la última carpeta, en minúsculas y sin caracteres raros", () => {
    expect(folderSlug("one-star/productos")).toBe("productos")
    expect(folderSlug("one-star/Logos Marcas/")).toBe("logos-marcas")
    expect(folderSlug("one-star/Campaña")).toBe("campana")
    expect(folderSlug(undefined)).toBe("productos")
    expect(folderSlug("///")).toBe("productos")
  })
})

describe("loadSharp", () => {
  it("devuelve null si sharp no está en ninguna ubicación", () => {
    expect(loadSharp("/ruta/que/no/existe")).toBeNull()
  })

  it("encuentra el sharp que trae Next en este repo y convierte a WebP de verdad", async () => {
    const sharp = loadSharp()
    if (!sharp) return // Entorno sin sharp: el adaptador sube el original (cubierto arriba).
    const png = await (sharp as unknown as (o: unknown) => { png(): { toBuffer(): Promise<Buffer> } })({
      create: { width: 3000, height: 1000, channels: 3, background: "#ff0000" },
    })
      .png()
      .toBuffer()
    const fetchMock = vi.fn(async () => okResponse())
    vi.stubEnv("FOTOS_BASE_URL", BASE)
    vi.stubEnv("FOTOS_UPLOAD_SECRET", "s")
    await new CloudflareAdapter({ fetch: fetchMock as unknown as typeof fetch }).uploadImage(dataUri("image/png", png))
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    const meta = await sharp(Buffer.from(init.body as Uint8Array)).metadata()
    expect(meta).toMatchObject({ format: "webp", width: 2400, height: 800 })
    vi.unstubAllEnvs()
  })
})
