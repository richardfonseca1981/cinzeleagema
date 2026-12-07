import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetProductionShellCacheForTests, getProductionShell, injectHeadIntoShell } from "../src/lib/seo/spaShell";

const REAL_SHELL = `<!doctype html>
<html lang="pt-BR">
  <head>
    <title>Cinzel e a Gema — Pedras Preciosas</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/assets/index-aBc123.js"></script>
  </body>
</html>
`;

function mockFetchResolved(body: string, ok = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce({ ok, status: ok ? 200 : 500, text: async () => body } as unknown as Response)
  );
}

function mockFetchRejected(error = new Error("network down")) {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(error));
}

describe("getProductionShell", () => {
  beforeEach(() => {
    __resetProductionShellCacheForTests();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("busca o index.html da produção e devolve o HTML", async () => {
    mockFetchResolved(REAL_SHELL);

    const html = await getProductionShell();

    expect(html).toBe(REAL_SHELL);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/index.html"), expect.anything());
  });

  it("reutiliza o cache dentro do TTL sem buscar de novo", async () => {
    mockFetchResolved(REAL_SHELL);
    await getProductionShell();

    vi.setSystemTime(new Date("2026-01-01T12:03:00.000Z")); // 3 min depois, dentro do TTL de 5 min
    await getProductionShell();

    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("busca de novo depois do TTL expirar", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => REAL_SHELL } as Response)
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => "<html>novo build</html>" } as Response);
    vi.stubGlobal("fetch", fetchMock);

    await getProductionShell();
    vi.setSystemTime(new Date("2026-01-01T12:06:00.000Z")); // > 5 min depois

    const html = await getProductionShell();

    expect(html).toBe("<html>novo build</html>");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("mantém o último shell em cache quando a busca falha", async () => {
    mockFetchResolved(REAL_SHELL);
    await getProductionShell();

    vi.setSystemTime(new Date("2026-01-01T12:10:00.000Z"));
    mockFetchRejected();

    const html = await getProductionShell();
    expect(html).toBe(REAL_SHELL);
  });

  it("cai no shell degradado (com <div id=\"root\">) quando nunca houve cache e a busca falha", async () => {
    mockFetchRejected();

    const html = await getProductionShell();

    expect(html).toContain('<div id="root">');
  });

  it("cai no shell degradado quando a resposta não é 200", async () => {
    mockFetchResolved("erro", false);

    const html = await getProductionShell();

    expect(html).toContain('<div id="root">');
  });
});

describe("injectHeadIntoShell", () => {
  it("troca o conteúdo de <head> preservando o resto do documento", () => {
    const result = injectHeadIntoShell(REAL_SHELL, '    <title>Ametista — Cinzel e a Gema</title>\n    <link rel="canonical" href="https://www.cinzeleagema.com.br/catalogo/ametista-abc123" />');

    expect(result).toContain("<title>Ametista — Cinzel e a Gema</title>");
    expect(result).not.toContain("Pedras Preciosas</title>");
    expect(result).toContain('<link rel="canonical" href="https://www.cinzeleagema.com.br/catalogo/ametista-abc123" />');
    expect(result).toContain('<div id="root"></div>');
    expect(result).toContain('<script type="module" src="/assets/index-aBc123.js"></script>');
  });
});
