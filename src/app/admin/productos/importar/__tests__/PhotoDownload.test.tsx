import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

vi.mock("../actions", () => ({ getPhotoDownloadBrandsAction: vi.fn(() => new Promise(() => {})) }))

import { PhotoDownload } from "../PhotoDownload"

describe("PhotoDownload", () => {
  it("mientras cargan las marcas, el botón no descarga nada", () => {
    const html = renderToStaticMarkup(<PhotoDownload />)

    expect(html).toContain("Cargando marcas…")
    expect(html).toContain('aria-disabled="true"')
    expect(html).toContain("Descargar fotos (.zip)")
    expect(html).not.toContain('href="/admin/productos/fotos')
  })
})
