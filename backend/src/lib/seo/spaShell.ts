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

// Janela "rápida": dentro dela, serve o cache sem nem tentar a rede — mesmo
// valor de antes deste PR (fix/spa-shell-fallback).
const FRESH_TTL_MS = 5 * 60 * 1000;
// Janela "longa" (fix/spa-shell-fallback): um shell validado continua sendo
// servido como último recurso em caso de falha por até 24h, bem além da
// janela rápida — cobre qualquer instabilidade transitória entre o Railway
// (backend) e a Vercel (frontend) sem nunca degradar a resposta de um robô
// de busca. Passado isso, o cache deixa de contar como "shell bom" (ver
// `unavailable` abaixo) — nunca serve um build velho demais indefinidamente.
const LONG_RETENTION_MS = 24 * 60 * 60 * 1000;

// Shell aceito só se tiver o <script type="module"> que carrega o bundle
// real da SPA a partir de /assets/ — uma resposta 200 que não é o
// index.html do build (challenge page, HTML de erro genérico servido com
// status 200 por algum proxy/CDN intermediário etc.) é tratada como falha
// de busca, nunca como shell válido.
function isValidShell(html: string): boolean {
  return /<script[^>]*\btype=["']module["']/i.test(html) && html.includes("/assets/");
}

export type ShellStatus = "live" | "cache" | "stale" | "unavailable";

export type ShellResult = { status: "live" | "cache" | "stale"; html: string } | { status: "unavailable"; html: null };

interface ShellCache {
  html: string;
  fetchedAt: number;
}

let cache: ShellCache | null = null;
// Evita empilhar buscas em segundo plano quando várias requisições de robô
// chegam juntas durante a janela "stale" (fresca vencida, ainda dentro da
// retenção longa).
let backgroundRefreshInFlight: Promise<void> | null = null;

type FetchFailureReason = "network_error" | "timeout" | "bad_status" | "invalid_content";

class ShellFetchError extends Error {
  constructor(public reason: FetchFailureReason, message: string) {
    super(message);
  }
}

// Nunca loga valor de variável de ambiente — só a URL já pública (mesma que
// aparece no <link rel="canonical"> servido ao próprio robô) e o motivo
// categorizado da falha.
function logShellFailure(reason: FetchFailureReason, detail: string): void {
  console.error(`[spaShell] Falha ao buscar o shell de produção (motivo: ${reason}) em ${SHELL_URL}: ${detail}`);
}

async function fetchAndValidateShell(): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(SHELL_URL, { signal: controller.signal });
  } catch (err) {
    const reason: FetchFailureReason = err instanceof Error && err.name === "AbortError" ? "timeout" : "network_error";
    const detail = err instanceof Error ? err.message : String(err);
    logShellFailure(reason, detail);
    throw new ShellFetchError(reason, detail);
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    logShellFailure("bad_status", `HTTP ${res.status}`);
    throw new ShellFetchError("bad_status", `HTTP ${res.status}`);
  }

  const html = await res.text();
  if (!isValidShell(html)) {
    logShellFailure("invalid_content", `corpo sem <script type="module"> com /assets/ (${html.length} bytes recebidos)`);
    throw new ShellFetchError("invalid_content", "conteúdo não é o index.html real do build");
  }

  return html;
}

function scheduleBackgroundRefresh(): void {
  if (backgroundRefreshInFlight) return;
  backgroundRefreshInFlight = fetchAndValidateShell()
    .then((html) => {
      cache = { html, fetchedAt: Date.now() };
    })
    .catch(() => {
      // Falha já logada em fetchAndValidateShell; cache atual (stale) continua valendo.
    })
    .finally(() => {
      backgroundRefreshInFlight = null;
    });
}

// Nunca lança. Resolve para um dos 4 estados observáveis (ver X-Spa-Shell em
// routes/preview.routes.ts):
//  - live: buscou agora e validou com sucesso.
//  - cache: dentro da janela rápida (5 min) — serviu sem bater na rede.
//  - stale: janela rápida vencida (ou busca em primeiro plano falhou), mas
//    ainda dentro da retenção longa (24h) — serve o último shell bom e
//    dispara uma renovação em segundo plano, sem bloquear esta resposta.
//  - unavailable: nunca houve shell bom em cache, ou o que havia passou da
//    retenção longa e a tentativa de renovar também falhou. NUNCA um corpo
//    HTML degradado — quem chama decide o que fazer (ver preview.routes.ts,
//    503 com Retry-After para robô de busca).
export async function getProductionShell(): Promise<ShellResult> {
  const now = Date.now();

  if (!cache) {
    try {
      const html = await fetchAndValidateShell();
      cache = { html, fetchedAt: now };
      return { status: "live", html };
    } catch {
      return { status: "unavailable", html: null };
    }
  }

  const age = now - cache.fetchedAt;

  if (age <= FRESH_TTL_MS) {
    return { status: "cache", html: cache.html };
  }

  if (age <= LONG_RETENTION_MS) {
    scheduleBackgroundRefresh();
    return { status: "stale", html: cache.html };
  }

  // Cache passou da retenção longa: não é mais "um shell bom em cache" —
  // tenta renovar em primeiro plano antes de desistir.
  try {
    const html = await fetchAndValidateShell();
    cache = { html, fetchedAt: now };
    return { status: "live", html };
  } catch {
    return { status: "unavailable", html: null };
  }
}

// Busca o shell uma vez na inicialização do servidor (ver backend/src/index.ts)
// — sem isso, a primeira requisição de robô depois de cada deploy/restart do
// Railway encontrava o cache vazio e dependia só da rede naquele instante.
// Nunca lança: só loga o resultado.
export async function warmProductionShellCache(): Promise<void> {
  const result = await getProductionShell();
  if (result.status === "unavailable") {
    console.error("[spaShell] Aquecimento do cache na inicialização falhou — sem shell bom disponível ainda.");
  } else {
    console.log(`[spaShell] Cache aquecido na inicialização (status: ${result.status}).`);
  }
}

// Mescla o <head> do shell real com o head de SEO gerado por peça
// (lib/seo/meta.ts buildHeadMarkup) — NUNCA substitui o <head> inteiro (bug
// corrigido em fix/search-bot-head-assets: a versão anterior descartava
// tudo que não fosse SEO, inclusive o <script type="module">/<link
// rel="stylesheet"> do bundle real, que no build do Vite ficam dentro do
// próprio <head> — ver dist/index.html). Regra: todo elemento do <head> do
// shell que NÃO for um dos elementos "de SEO" (title/description/canonical/
// robots/og:*/twitter:*/JSON-LD) é preservado tal como está (meta charset,
// viewport, favicon/manifest, theme-color, <script type="module">, <link
// rel="stylesheet">, modulepreload, preload de fonte etc.); os elementos de
// SEO do shell (title/description genéricos do index.html) são descartados
// e substituídos pelos gerados para a peça — nunca os dois ao mesmo tempo
// (sem duplicar title/canonical/description).
const SEO_OWNED_ELEMENT_PATTERN =
  /^<title\b|^<meta\b[^>]*\bname=["']description["']|^<meta\b[^>]*\bname=["']robots["']|^<link\b[^>]*\brel=["']canonical["']|^<meta\b[^>]*\bproperty=["']og:|^<meta\b[^>]*\bname=["']twitter:|^<script\b[^>]*\btype=["']application\/ld\+json["']/i;

const CHARSET_ELEMENT_PATTERN = /^<meta\b[^>]*\bcharset=/i;

// Tokeniza o conteúdo de um <head> (ou de um bloco de markup equivalente)
// elemento por elemento — sem dependência de parser de HTML: o conteúdo de
// <head> de um index.html do Vite é sempre uma sequência de elementos
// "folha" (meta/link/base sem fechamento, ou title/script/style com
// fechamento), nunca aninhados entre si. `[^>]*` já cobre atributos
// multilinha (inclusive o estilo do frontend/index.html de dev, com
// `name`/`content` em linhas separadas) porque só exclui o caractere `>`.
function splitHeadElements(headInner: string): string[] {
  const pattern = /<(?:meta|link|base)\b[^>]*>|<(title|script|style)\b[^>]*>[\s\S]*?<\/\1>/gi;
  return headInner.match(pattern) ?? [];
}

function extractHeadInner(html: string): string {
  return html.match(/<head>([\s\S]*?)<\/head>/i)?.[1] ?? "";
}

export function mergeHeadIntoShell(shellHtml: string, seoHeadMarkup: string): string {
  const shellKeepers = splitHeadElements(extractHeadInner(shellHtml)).filter(
    (element) => !SEO_OWNED_ELEMENT_PATTERN.test(element.trim())
  );
  // A própria `<meta charset>` gerada (buildHeadMarkup) nunca entra aqui —
  // o shell real já tem a sua (sempre a primeira tag do <head> de um build
  // do Vite); duplicar charset é inválido e desnecessário.
  const seoElements = splitHeadElements(seoHeadMarkup).filter((element) => !CHARSET_ELEMENT_PATTERN.test(element.trim()));

  const mergedHeadInner = [...shellKeepers, ...seoElements].map((element) => `    ${element.trim()}`).join("\n");
  return shellHtml.replace(/<head>[\s\S]*?<\/head>/i, `<head>\n${mergedHeadInner}\n  </head>`);
}

// Exposto só para os testes resetarem o estado do módulo entre casos.
export function __resetProductionShellCacheForTests(): void {
  cache = null;
  backgroundRefreshInFlight = null;
}
