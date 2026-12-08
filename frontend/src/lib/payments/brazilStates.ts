// Mesma lista de backend/src/schemas/checkout.schema.ts (BRAZIL_UFS) —
// duplicada de propósito (frontend não importa código do backend); usada
// tanto no <select> de UF quanto na validação client-side.
export const BRAZIL_UFS = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG",
  "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
] as const;
