// Escopo de categorias do site cobertas pelo modelo do Mercado Livre
// "Pedra Preciosa e Semipreciosa" (feat/exportar-mercado-livre). Peças
// soltas, brutas ou polidas — Homedecor e Acessorios são objetos
// decorativos/utilitários, não "pedra preciosa ou semipreciosa" no sentido
// da categoria da ML, e ficam de fora (decisão do dono do produto).
//
// Única fonte da verdade: quando a loja tiver modelos de outras categorias
// da ML (ex.: Joias), amplie esta lista — nunca duplique o nome da categoria
// em outro lugar do código. Qualquer categoria do site que não conste aqui
// (inclusive uma nova categoria criada depois, nunca vista por esta lista)
// é tratada como não suportada, sem bloquear as demais peças da exportação.
export const ML_SUPPORTED_CATEGORY_NAMES = ["Pedras Brutas", "Pedras Polidas", "Big", "Formas"] as const;

// Category.name é texto livre, editável pelo admin (ver categoryAdmin.routes.ts
// "renomear categoria") — nada impede alguém de renomear "Pedras Brutas" para
// "PEDRAS BRUTAS" (bug real encontrado: produção tem os nomes em caixa alta).
// A comparação precisa ignorar maiúsculas/minúsculas, acentuação e espaços
// extras — normaliza as DUAS pontas (a constante acima e o valor vindo do
// banco) do mesmo jeito antes de comparar, nunca o valor bruto.
// U+0300-U+036F = bloco Unicode "Combining Diacritical Marks" (o que o NFD
// separa de uma letra acentuada, ex.: "á" -> "a" + U+0301).
const DIACRITICS_PATTERN = new RegExp("[̀-ͯ]", "g");

function normalizeCategoryName(name: string): string {
  return name
    .normalize("NFD")
    .replace(DIACRITICS_PATTERN, "") // remove os acentos (diacríticos combinantes), já separados pelo NFD
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}

const NORMALIZED_SUPPORTED_CATEGORY_NAMES = new Set(ML_SUPPORTED_CATEGORY_NAMES.map(normalizeCategoryName));

export function isCategorySupportedForMl(categoryName: string | null | undefined): boolean {
  if (!categoryName || !categoryName.trim()) return false;
  return NORMALIZED_SUPPORTED_CATEGORY_NAMES.has(normalizeCategoryName(categoryName));
}
