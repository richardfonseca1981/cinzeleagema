// Classifica o User-Agent das requisições que chegam em routes/preview.routes.ts
// — todas já filtradas pelo rewrite condicional de frontend/vercel.json (as
// 3 regras com "has"/user-agent), nunca vistas por um navegador comum.
// Duas categorias com comportamento diferente na mesma rota:
//  - crawler de prévia social (WhatsApp/Facebook/Twitter/etc.): não executa
//    JS, só lê o <head> — mantém o HTML mínimo de sempre (corpo vazio).
//  - robô de busca (Googlebot e equivalentes): executa JS, mas a Rodada 1/2
//    nunca deu a ele um <head> correto na primeira resposta (ver CONTEXT.md
//    "SEO — Googlebot sem corpo canônico"), então agora também recebe o
//    corpo real da SPA (ver renderSearchBotHtml em lib/seo/meta.ts).
//
// MANTER EM SINERGIA com a lista de user-agents em frontend/vercel.json (as
// 3 ocorrências do campo "has"): esta lista é o subconjunto desses que deve
// cair no ramo "robô de busca" dentro do backend — o restante da lista do
// vercel.json (crawlers de prévia social) cai no ramo antigo por exclusão.
//
// Storebot-Google e AdsBot-Google ficam de FORA de propósito (decisão do
// produto para este PR): o Merchant Center lê hoje a SPA normal, e incluir
// esses agentes aqui mudaria o que ele recebe sem necessidade — avaliar em
// outro PR.
const SEARCH_ENGINE_BOT_PATTERN =
  /Googlebot|Google-InspectionTool|Bingbot|Applebot|DuckDuckBot|YandexBot/i;

export function isSearchEngineBot(userAgent: string | string[] | undefined): boolean {
  if (!userAgent) return false;
  const value = Array.isArray(userAgent) ? userAgent.join(" ") : userAgent;
  return SEARCH_ENGINE_BOT_PATTERN.test(value);
}
