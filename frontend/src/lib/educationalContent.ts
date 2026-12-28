import { minerals, pieceTypes, type EducationalEntry, type PieceTypeEntry } from "../content/mineralContent";

// Lógica pura dos blocos "Sobre este mineral"/"Sobre este tipo de peça" (ver
// pages/ProductDetail.tsx) — sem React, testável isolada (mesmo princípio de
// lib/categorization.ts/productOrder.ts). Nunca lê nem altera dado cadastrado
// da peça: só decide, a partir do NOME, qual conteúdo educativo fixo mostrar.

// "(53x28x11 cm)" / "(30x22 cm)" — só remove parênteses que são claramente
// medida (dígitos, "x" e opcionalmente "cm"), nunca um parêntese com texto
// real (ex.: "Esfera de Pegmatito (feldspato, mica e turmalina negra)", onde
// o conteúdo entre parênteses é informação de mineral que o resolver PRECISA
// ler).
const MEASUREMENT_PARENS = /\(\s*\d+(?:[.,]\d+)?\s*x\s*\d+(?:[.,]\d+)?(?:\s*x\s*\d+(?:[.,]\d+)?)?\s*cm\s*\)/gi;

const DIACRITIC_MARKS = /[̀-ͯ]/g;

// Minúsculas, sem acento, hífen/pontuação vira espaço, espaços colapsados —
// MESMA normalização aplicada às `keywords` em content/mineralContent.ts (as
// keywords já estão escritas neste formato, prontas para comparar direto).
export function normalizeProductNameForMatching(name: string | null | undefined): string {
  return (name ?? "")
    .replace(MEASUREMENT_PARENS, " ")
    .normalize("NFD")
    .replace(DIACRITIC_MARKS, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

// Match por PALAVRA/FRASE inteira (nunca substring solta dentro de outra
// palavra) — nome e keyword são comparados com espaço nas bordas, igual a
// procurar " agata " dentro de " agata dendritica " (bate) sem bater em
// " agatas " ou em qualquer palavra que só contenha "agata" como pedaço.
function findEarliestMatchIndex(paddedName: string, keywords: string[]): number | null {
  let earliest: number | null = null;
  for (const keyword of keywords) {
    const paddedKeyword = ` ${keyword} `;
    const idx = paddedName.indexOf(paddedKeyword);
    if (idx !== -1 && (earliest === null || idx < earliest)) earliest = idx;
  }
  return earliest;
}

export interface EducationalBlocks {
  pieceType: PieceTypeEntry | null;
  minerals: EducationalEntry[];
}

// Minerais: até 2.
// 1º (MATERIAL PRINCIPAL) = o mineral citado mais à ESQUERDA no nome (posição
// da primeira ocorrência de qualquer keyword sua), sempre entra quando há
// pelo menos um mineral reconhecido.
// 2º = entre os minerais restantes (depois de aplicar a supressão), o de
// maior PRIORIDADE (= ordem do array `minerals`, mais específico primeiro —
// ex.: "ametista"/"citrino" antes do "quartzo" genérico, "ágata dendrítica"
// antes de "ágata"), nunca por posição no nome.
// `suppressedByKeys` evita mostrar o texto genérico de uma família quando o
// texto específico da mesma família já casou (ver comentários em
// mineralContent.ts) — a supressão é aplicada ANTES de escolher o principal,
// então um mineral suprimido nunca vira material principal.
function resolveMinerals(paddedName: string): EducationalEntry[] {
  const matchedKeys = new Set(
    minerals.filter((entry) => findEarliestMatchIndex(paddedName, entry.keywords) !== null).map((entry) => entry.key)
  );

  const visible = minerals.filter(
    (entry) => matchedKeys.has(entry.key) && !entry.suppressedByKeys?.some((key) => matchedKeys.has(key))
  );
  if (visible.length === 0) return [];

  let main = visible[0];
  let mainIndex = findEarliestMatchIndex(paddedName, main.keywords) as number;
  for (const entry of visible.slice(1)) {
    const idx = findEarliestMatchIndex(paddedName, entry.keywords) as number;
    if (idx < mainIndex) {
      main = entry;
      mainIndex = idx;
    }
  }

  const second = visible.find((entry) => entry.key !== main.key);
  return second ? [main, second] : [main];
}

// Tipo de peça: no máximo 1. Entre as entradas "primárias" (sem `fallback`),
// vence a que aparece mais à ESQUERDA no nome (o tipo principal costuma vir
// no começo do nome cadastrado, ex.: "Obelisco de Ágata Dendrítica com Geodo
// de Quartzo" -> obelisco, não geodo). "bruta-polida" é descritor de
// ACABAMENTO (quase sempre aparece junto de outro tipo) — só é usada quando
// nenhuma entrada primária bateu.
function resolvePieceType(paddedName: string): PieceTypeEntry | null {
  let best: { entry: PieceTypeEntry; index: number } | null = null;
  for (const entry of pieceTypes) {
    if (entry.fallback) continue;
    const idx = findEarliestMatchIndex(paddedName, entry.keywords);
    if (idx !== null && (best === null || idx < best.index)) best = { entry, index: idx };
  }
  if (best) return best.entry;

  for (const entry of pieceTypes) {
    if (!entry.fallback) continue;
    if (findEarliestMatchIndex(paddedName, entry.keywords) !== null) return entry;
  }
  return null;
}

// Nome sem nenhuma keyword conhecida (ou peça sem nome) -> os dois campos
// vêm vazios/null e a página não mostra nenhum bloco (ver ProductDetail.tsx).
export function resolveEducationalBlocks(productName: string | null | undefined): EducationalBlocks {
  const normalized = normalizeProductNameForMatching(productName);
  const paddedName = ` ${normalized} `;

  return {
    pieceType: resolvePieceType(paddedName),
    minerals: resolveMinerals(paddedName),
  };
}
