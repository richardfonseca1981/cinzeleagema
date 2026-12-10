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

export function isCategorySupportedForMl(categoryName: string | null | undefined): boolean {
  if (!categoryName) return false;
  return (ML_SUPPORTED_CATEGORY_NAMES as readonly string[]).includes(categoryName);
}
