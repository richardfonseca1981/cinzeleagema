// Validação de CPF/CNPJ pelo algoritmo real de dígito verificador (módulo
// 11) — não é só checagem de tamanho. Puro, sem dependência de Prisma/env,
// usado pelo schema de checkout (feat/pagamento-checkout-api).

function allDigitsEqual(digits: string): boolean {
  return digits.split("").every((d) => d === digits[0]);
}

function checkDigit(digits: string, weights: number[]): number {
  const sum = weights.reduce((acc, weight, i) => acc + Number(digits[i]) * weight, 0);
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

// Recebe só dígitos (sem máscara) — quem chama já normalizou.
export function isValidCpf(digits: string): boolean {
  if (digits.length !== 11 || allDigitsEqual(digits)) return false;

  const firstCheck = checkDigit(digits, [10, 9, 8, 7, 6, 5, 4, 3, 2]);
  if (firstCheck !== Number(digits[9])) return false;

  const secondCheck = checkDigit(digits, [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  return secondCheck === Number(digits[10]);
}

export function isValidCnpj(digits: string): boolean {
  if (digits.length !== 14 || allDigitsEqual(digits)) return false;

  const firstCheck = checkDigit(digits, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  if (firstCheck !== Number(digits[12])) return false;

  const secondCheck = checkDigit(digits, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return secondCheck === Number(digits[13]);
}

// CPF (11 dígitos) ou CNPJ (14 dígitos) — nenhum outro tamanho é aceito.
export function isValidCpfOrCnpj(digits: string): boolean {
  if (digits.length === 11) return isValidCpf(digits);
  if (digits.length === 14) return isValidCnpj(digits);
  return false;
}
