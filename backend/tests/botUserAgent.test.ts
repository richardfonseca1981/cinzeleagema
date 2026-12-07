import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { isSearchEngineBot } from "../src/lib/seo/botUserAgent";

const SEARCH_BOT_UAS = [
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "Googlebot-Image/1.0",
  "Google-InspectionTool/1.0",
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Bingbot/2.0; +http://www.bing.com/bingbot.htm)",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/7.0 Mobile/15E148 Safari/604.1 (Applebot/0.1; +http://www.apple.com/go/applebot)",
  "DuckDuckBot/1.1; (+http://duckduckgo.com/duckduckbot.html)",
  "Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)",
];

const SOCIAL_PREVIEW_UAS = [
  "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  "Twitterbot/1.0",
  "WhatsApp/2.23.20.0 A",
  "LinkedInBot/1.0 (compatible; Mozilla/5.0)",
  "Slackbot-LinkExpanding 1.0",
  "TelegramBot (like TwitterBot)",
];

const NON_SEARCH_BOT_UAS = [
  ...SOCIAL_PREVIEW_UAS,
  "Storebot-Google",
  "AdsBot-Google (+http://www.google.com/adsbot.html)",
  "Mediapartners-Google",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
];

describe("isSearchEngineBot", () => {
  it.each(SEARCH_BOT_UAS)("reconhece robô de busca: %s", (ua) => {
    expect(isSearchEngineBot(ua)).toBe(true);
  });

  it.each(NON_SEARCH_BOT_UAS)("NÃO reconhece como robô de busca: %s", (ua) => {
    expect(isSearchEngineBot(ua)).toBe(false);
  });

  it("devolve false para User-Agent ausente", () => {
    expect(isSearchEngineBot(undefined)).toBe(false);
  });
});

// Garante que frontend/vercel.json (as 3 ocorrências de "has"/user-agent) e
// este classificador nunca saem de sincronia: todo robô de busca listado
// aqui precisa casar com a regex do vercel.json (senão a requisição nem
// chega no backend), e Storebot-Google/AdsBot-Google (excluídos de
// propósito, ver CONTEXT.md) precisam continuar de fora dos dois.
describe("regex de User-Agent em frontend/vercel.json", () => {
  const vercelConfigPath = path.resolve(__dirname, "../../frontend/vercel.json");
  const vercelConfig = JSON.parse(fs.readFileSync(vercelConfigPath, "utf-8")) as {
    rewrites: { source: string; has?: { type: string; key: string; value: string }[] }[];
  };

  const uaRewrites = vercelConfig.rewrites.filter((r) => r.has?.some((h) => h.key === "user-agent"));

  it("as 3 rotas de preview condicionadas por User-Agent existem (/, /catalogo, /catalogo/:slugComId)", () => {
    expect(uaRewrites.map((r) => r.source).sort()).toEqual(["/", "/catalogo", "/catalogo/:slugComId"]);
  });

  it("as 3 regras usam exatamente a mesma regex de User-Agent", () => {
    const patterns = uaRewrites.map((r) => r.has!.find((h) => h.key === "user-agent")!.value);
    expect(new Set(patterns).size).toBe(1);
  });

  const pattern = uaRewrites[0].has!.find((h) => h.key === "user-agent")!.value;
  const regex = new RegExp(pattern);

  it.each([...SEARCH_BOT_UAS, ...SOCIAL_PREVIEW_UAS])("casa com %s", (ua) => {
    expect(regex.test(ua)).toBe(true);
  });

  it.each([
    "Storebot-Google",
    "AdsBot-Google (+http://www.google.com/adsbot.html)",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  ])("NÃO casa com %s", (ua) => {
    expect(regex.test(ua)).toBe(false);
  });
});
