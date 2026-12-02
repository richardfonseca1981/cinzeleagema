import { env } from "../env";

// Corpo real da SPA (frontend/index.html já buildado, com os <script>/<link>
// de asset já com hash do build atual) a ser injetado atrás do <head>
// correto montado por lib/seo/meta.ts, só para robôs de busca (ver
// routes/preview.routes.ts + botUserAgent.ts). Decisão deste PR: em vez de
// acoplar o backend ao build do frontend (copiar dist/index.html para o
// repo do backend, ou montar os dois num único deploy), o backend busca o
// HTML da própria produção em runtime — SITE_URL já é o mesmo host servido
// pela Vercel (ver PUBLIC_SITE_URL em lib/env.ts), e pedir "/index.html"
// diretamente bate no arquivo estático do build (prioridade do filesystem
// sobre os rewrites condicionais do vercel.json), nunca cai de volta nesta
// mesma rota de preview — sem risco de loop. Reflete sempre o último deploy
// do frontend, sem precisar coordenar deploy dos dois serviços.
const SHELL_URL = `${env.PUBLIC_SITE_URL}/index.html`;
const FETCH_TIMEOUT_MS = 3000;
const CACHE_TTL_MS = 5 * 60 * 1000;

// Último recurso: nunca existiu cache em memória (primeiro boot) E a busca
// falhou (frontend/Vercel fora do ar) — o robô ainda recebe o <head> correto
// (o que importa para o canonical/title), só não recebe o <body> real da
// SPA. Degradado, mas nunca um 500.
const DEGRADED_SHELL = `<!doctype html>
<html lang="pt-BR">
  <head></head>
  <body>
    <div id="root"></div>
  </body>
</html>
`;

interface ShellCache {
  html: string;
  fetchedAt: number;
}

let cache: ShellCache | null = null;

async function fetchShellFromProduction(): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(SHELL_URL, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Shell da produção respondeu HTTP ${res.status}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

// Nunca lança: se a busca falhar, cai no último HTML em cache (mesmo
// desatualizado — o shell só muda em deploy do frontend, então um shell de
// alguns minutos atrás continua válido) ou, sem nenhum cache ainda, no
// DEGRADED_SHELL acima.
export async function getProductionShell(): Promise<string> {
  if (cache && Date.now() - cache.fetchedAt <= CACHE_TTL_MS) {
    return cache.html;
  }

  try {
    const html = await fetchShellFromProduction();
    cache = { html, fetchedAt: Date.now() };
    return html;
  } catch (err) {
    console.error("Falha ao buscar o shell de produção para robôs de busca:", err);
    return cache ? cache.html : DEGRADED_SHELL;
  }
}

// Troca o conteúdo de <head>...</head> do shell pelo head já montado por
// lib/seo/meta.ts (buildHeadMarkup), preservando o resto do documento
// (lang, <body> com os scripts/assets reais do build) intacto.
export function injectHeadIntoShell(shellHtml: string, headMarkup: string): string {
  return shellHtml.replace(/<head>[\s\S]*?<\/head>/i, `<head>\n${headMarkup}\n  </head>`);
}

// Exposto só para os testes resetarem o estado do módulo entre casos.
export function __resetProductionShellCacheForTests(): void {
  cache = null;
}
