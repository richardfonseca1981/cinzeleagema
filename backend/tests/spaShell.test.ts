import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetProductionShellCacheForTests, getProductionShell, mergeHeadIntoShell } from "../src/lib/seo/spaShell";

// Estrutura REAL de um build do Vite (copiada de frontend/dist/index.html
// depois de `npm run build`, com hash de asset fixo pra ficar determinístico
// nos testes) — fix/search-bot-head-assets: a fixture antiga deste arquivo
// colocava o <script type="module"> dentro do <body>, quando na realidade
// ele (e o <link rel="stylesheet">) ficam dentro do <head>, depois dos
// ícones/manifest. Essa diferença escondeu o bug de `injectHeadIntoShell`
// (agora `mergeHeadIntoShell`) substituir o <head> inteiro em vez de
// mesclar — os testes antigos nunca tinham nada "não-SEO" dentro do <head>
// pra perder. Inclui também `modulepreload`/preload de fonte (não presentes
// no build atual, mas cobertos aqui porque podem aparecer em builds
// futuros com code-splitting ou self-hosted fonts).
const REAL_SHELL = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="Cinzel e a Gema — curadoria e comercialização de pedras preciosas, com foco em qualidade e procedência." />
    <title>Cinzel e a Gema — Pedras Preciosas</title>
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="icon" type="image/x-icon" href="/favicon.ico" sizes="any" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <link rel="manifest" href="/site.webmanifest" />
    <meta name="theme-color" content="#00020C" />
    <link rel="modulepreload" crossorigin href="/assets/vendor-xYz789.js" />
    <link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/cinzel-wXy123.woff2" />
    <script type="module" crossorigin src="/assets/index-aBc123.js"></script>
    <link rel="stylesheet" crossorigin href="/assets/index-aBc123.css">
  </head>
  <body>
    <div id="root"></div>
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

describe("mergeHeadIntoShell", () => {
  // Mesmo formato de buildHeadMarkup (lib/seo/meta.ts) para uma peça —
  // inclui de propósito a própria <meta charset> gerada, pra testar que ela
  // nunca duplica a do shell.
  const PRODUCT_SEO_HEAD = `    <meta charset="UTF-8" />
    <title>Ametista Uruguaia — Cinzel e a Gema</title>
    <meta name="description" content="Ametista Uruguaia — pedra preciosa à venda na Cinzel e a Gema." />
    <link rel="canonical" href="https://www.cinzeleagema.com.br/catalogo/ametista-uruguaia-abc123" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Cinzel e a Gema" />
    <meta property="og:title" content="Ametista Uruguaia — Cinzel e a Gema" />
    <meta property="og:description" content="Ametista Uruguaia — pedra preciosa à venda na Cinzel e a Gema." />
    <meta property="og:url" content="https://www.cinzeleagema.com.br/catalogo/ametista-uruguaia-abc123" />
    <meta property="og:image" content="https://www.cinzeleagema.com.br/og/ametista-uruguaia-abc123.jpg" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="Ametista Uruguaia — Cinzel e a Gema" />
    <meta name="twitter:description" content="Ametista Uruguaia — pedra preciosa à venda na Cinzel e a Gema." />
    <script type="application/ld+json">{"@type":"BreadcrumbList","itemListElement":[]}</script>
    <script type="application/ld+json">{"@type":"Product","name":"Ametista Uruguaia"}</script>`;

  function merge(): string {
    return mergeHeadIntoShell(REAL_SHELL, PRODUCT_SEO_HEAD);
  }

  it("título/description/canonical da peça aparecem exatamente uma vez, sem nada genérico residual", () => {
    const result = merge();

    expect(result.match(/<title>/gi) ?? []).toHaveLength(1);
    expect(result).toContain("<title>Ametista Uruguaia — Cinzel e a Gema</title>");
    expect(result).not.toContain("Pedras Preciosas</title>");

    expect(result.match(/<meta[^>]*\bname=["']description["']/gi) ?? []).toHaveLength(1);
    expect(result).toContain('content="Ametista Uruguaia — pedra preciosa à venda na Cinzel e a Gema."');
    expect(result).not.toContain("curadoria e comercialização de pedras preciosas");

    expect(result.match(/<link[^>]*\brel=["']canonical["']/gi) ?? []).toHaveLength(1);
    expect(result).toContain('href="https://www.cinzeleagema.com.br/catalogo/ametista-uruguaia-abc123"');
  });

  it("OG/Twitter e os dois blocos JSON-LD da peça estão presentes", () => {
    const result = merge();

    expect(result).toContain('<meta property="og:title" content="Ametista Uruguaia — Cinzel e a Gema" />');
    expect(result).toContain('<meta property="og:image" content="https://www.cinzeleagema.com.br/og/ametista-uruguaia-abc123.jpg" />');
    expect(result).toContain('<meta name="twitter:title" content="Ametista Uruguaia — Cinzel e a Gema" />');
    expect(result).toContain('"@type":"Product"');
    expect(result).toContain('"@type":"BreadcrumbList"');
  });

  it("meta charset nunca duplica (fica só a do shell, mesmo o markup gerado trazendo uma própria)", () => {
    const result = merge();

    expect(result.match(/<meta[^>]*\bcharset=/gi) ?? []).toHaveLength(1);
  });

  it("elementos NÃO-SEO do <head> real (viewport, ícones, manifest, theme-color, script do bundle, CSS, modulepreload, preload de fonte) ficam intactos", () => {
    const result = merge();

    expect(result).toContain('<meta name="viewport" content="width=device-width, initial-scale=1.0" />');
    expect(result).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />');
    expect(result).toContain('<link rel="icon" type="image/x-icon" href="/favicon.ico" sizes="any" />');
    expect(result).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />');
    expect(result).toContain('<link rel="manifest" href="/site.webmanifest" />');
    expect(result).toContain('<meta name="theme-color" content="#00020C" />');
    expect(result).toContain('<link rel="modulepreload" crossorigin href="/assets/vendor-xYz789.js" />');
    expect(result).toContain('<link rel="preload" as="font" type="font/woff2" crossorigin href="/assets/cinzel-wXy123.woff2" />');
    expect(result).toContain('<script type="module" crossorigin src="/assets/index-aBc123.js"></script>');
    expect(result).toContain('<link rel="stylesheet" crossorigin href="/assets/index-aBc123.css">');
  });

  it("o <body> inteiro (<div id=\"root\">) fica intacto, fora do <head>", () => {
    const result = merge();

    expect(result).toContain("<body>\n    <div id=\"root\"></div>\n  </body>");
  });

  it("sem noindex: nenhum <meta name=\"robots\"> sobra no resultado", () => {
    const result = merge();

    expect(result).not.toContain('name="robots"');
  });

  it("com noindex no markup gerado: exatamente um <meta name=\"robots\">, mesmo se o shell (nunca tem, mas defensivo) tivesse um próprio", () => {
    const headWithRobots = PRODUCT_SEO_HEAD.replace(
      "<title>Ametista Uruguaia — Cinzel e a Gema</title>",
      '<title>Ametista Uruguaia — Cinzel e a Gema</title>\n    <meta name="robots" content="noindex, follow" />'
    );
    const result = mergeHeadIntoShell(REAL_SHELL, headWithRobots);

    expect(result.match(/name="robots"/gi) ?? []).toHaveLength(1);
    expect(result).toContain('<meta name="robots" content="noindex, follow" />');
  });
});
