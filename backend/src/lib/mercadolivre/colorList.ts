// Lista de cores aceitas pelo modelo do Mercado Livre (coluna F, aba "Pedra
// Preciosa e Semipreciosa" > "extra info"!$A$4:$AZ$4) — a coluna em si é
// lenient na planilha (texto livre também passa), mas o pedido do dono do
// produto é usar sempre um valor desta lista nas sugestões/edição desta
// exportação. Extraída diretamente do modelo oficial (ver
// backend/docs/mercadolivre), na mesma ordem.
export const ML_COLOR_OPTIONS = [
  "Coral-claro",
  "Coral",
  "Laranja-claro",
  "Laranja-escuro",
  "Cáqui",
  "Verde-limão",
  "Verde-musgo",
  "Chocolate",
  "Palha",
  "Marrom-claro",
  "Marrom-escuro",
  "Dourado",
  "Vermelho",
  "Cinza",
  "Rosa",
  "Azul-turquesa",
  "Terracota",
  "Azul-marinho",
  "Índigo",
  "Bordô",
  "Rosa-chiclete",
  "Laranja",
  "Bege",
  "Nude",
  "Marrom",
  "Amarelo",
  "Creme",
  "Ocre",
  "Dourado-escuro",
  "Verde",
  "Verde-claro",
  "Verde-escuro",
  "Azul-celeste",
  "Água",
  "Azul-petróleo",
  "Azul",
  "Azul-claro",
  "Azul-aço",
  "Azul-escuro",
  "Violeta",
  "Lavanda",
  "Lilás",
  "Fúcsia",
  "Rosa-claro",
  "Rosa-pálido",
  "Violeta-escuro",
  "Preto",
  "Cinza-escuro",
  "Prateado",
  "Branco",
  "Ciano",
] as const;

export type MlColorOption = (typeof ML_COLOR_OPTIONS)[number];

export function isMlColorOption(value: string | null | undefined): value is MlColorOption {
  if (!value) return false;
  return (ML_COLOR_OPTIONS as readonly string[]).includes(value);
}
