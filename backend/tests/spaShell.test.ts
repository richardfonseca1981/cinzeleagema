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

// Resposta 200 "real" mas sem o bundle da SPA — ex.: um proxy/CDN intermediário
// devolvendo um HTML genérico (challenge page, página de erro própria) no
// lugar do index.html do build. Mesmo com status 200, não é um shell válido.
const SHELL_WITHOUT_BUNDLE = `<!doctype html>
<html lang="pt-BR">
  <head><title>Algo deu errado</title></head>
  <body><p>Tente novamente mais tarde.</p></body>
</html>
`;

function mockFetchResolvedOnce(body: string, status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce({ ok: status >= 200 && status < 300, status, text: async () => body } as unknown as Response)
  );
}

function mockFetchRejectedOnce(error = new Error("network down")) {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(error));
}

// Espera as microtasks da renovação em segundo plano (fire-and-forget)
// resolverem antes de inspecionar o cache/chamadas de fetch.
async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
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

  it("primeiro boot, busca com sucesso: status live", async () => {
    mockFetchResolvedOnce(REAL_SHELL);

    const result = await getProductionShell();

    expect(result).toEqual({ status: "live", html: REAL_SHELL });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/index.html"), expect.anything());
  });

  it("primeiro boot, busca falha (rede): status unavailable, nunca HTML degradado", async () => {
    mockFetchRejectedOnce();

    const result = await getProductionShell();

    expect(result).toEqual({ status: "unavailable", html: null });
  });

  it("primeiro boot, resposta não é 200: status unavailable", async () => {
    mockFetchResolvedOnce("erro", 500);

    const result = await getProductionShell();

    expect(result).toEqual({ status: "unavailable", html: null });
  });

  it("primeiro boot, HTML 200 mas sem <script type=\"module\"> de /assets/: status unavailable", async () => {
    mockFetchResolvedOnce(SHELL_WITHOUT_BUNDLE);

    const result = await getProductionShell();

    expect(result).toEqual({ status: "unavailable", html: null });
  });

  it("dentro da janela rápida (5 min): reutiliza o cache sem bater na rede — status cache", async () => {
    mockFetchResolvedOnce(REAL_SHELL);
    await getProductionShell();

    vi.setSystemTime(new Date("2026-01-01T12:03:00.000Z")); // 3 min depois
    const result = await getProductionShell();

    expect(result).toEqual({ status: "cache", html: REAL_SHELL });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("janela rápida vencida mas dentro da retenção longa (24h): serve o cache como stale e renova em segundo plano", async () => {
    mockFetchResolvedOnce(REAL_SHELL);
    await getProductionShell();

    vi.setSystemTime(new Date("2026-01-01T12:06:00.000Z")); // > 5 min
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, status: 200, text: async () => "<html>novo build</html>" } as Response);
    vi.stubGlobal("fetch", fetchMock);

    const result = await getProductionShell();

    // Responde imediatamente com o shell antigo (válido), sem esperar a rede.
    expect(result).toEqual({ status: "stale", html: REAL_SHELL });
  });

  it("renovação em segundo plano atualiza o cache para a próxima chamada", async () => {
    mockFetchResolvedOnce(REAL_SHELL);
    await getProductionShell();

    vi.setSystemTime(new Date("2026-01-01T12:06:00.000Z"));
    const NEW_SHELL = REAL_SHELL.replace("index-aBc123.js", "index-novoHash.js");
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, status: 200, text: async () => NEW_SHELL } as Response);
    vi.stubGlobal("fetch", fetchMock);

    await getProductionShell(); // dispara a renovação em segundo plano (stale)
    await flushMicrotasks();

    vi.setSystemTime(new Date("2026-01-01T12:06:01.000Z")); // ainda dentro da janela rápida a partir da renovação
    const next = await getProductionShell();

    expect(next).toEqual({ status: "cache", html: NEW_SHELL });
  });

  it("não empilha renovações em segundo plano concorrentes", async () => {
    mockFetchResolvedOnce(REAL_SHELL);
    await getProductionShell();

    vi.setSystemTime(new Date("2026-01-01T12:06:00.000Z"));
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => REAL_SHELL } as Response);
    vi.stubGlobal("fetch", fetchMock);

    await Promise.all([getProductionShell(), getProductionShell(), getProductionShell()]);
    await flushMicrotasks();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("cache passou da retenção longa (24h) e a renovação falha: status unavailable, nunca serve o build antigo demais", async () => {
    mockFetchResolvedOnce(REAL_SHELL);
    await getProductionShell();

    vi.setSystemTime(new Date("2026-01-02T12:00:01.000Z")); // > 24h depois
    mockFetchRejectedOnce();

    const result = await getProductionShell();

    expect(result).toEqual({ status: "unavailable", html: null });
  });

  it("cache passou da retenção longa (24h) mas a renovação funciona: status live com o shell novo", async () => {
    mockFetchResolvedOnce(REAL_SHELL);
    await getProductionShell();

    vi.setSystemTime(new Date("2026-01-02T12:00:01.000Z"));
    const NEW_SHELL = REAL_SHELL.replace("index-aBc123.js", "index-novoHash.js");
    mockFetchResolvedOnce(NEW_SHELL);

    const result = await getProductionShell();

    expect(result).toEqual({ status: "live", html: NEW_SHELL });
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
