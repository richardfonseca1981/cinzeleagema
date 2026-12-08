// Mesmo algoritmo (módulo 11) de backend/src/lib/validators/documentValidator.ts,
// duplicado de propósito no frontend — feedback imediato no formulário, sem
// esperar a resposta do servidor. O backend SEMPRE revalida (nunca confia só
// nisto); ver schemas/checkout.schema.ts.

function allDigitsEqual(digits: string): boolean {
  return digits.split("").every((d) => d === digits[0]);
}

function checkDigit(digits: string, weights: number[]): number {
  const sum = weights.reduce((acc, weight, i) => acc + Number(digits[i]) * weight, 0);
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

export function onlyDigits(raw: string): string {
  return raw.replace(/\D/g, "");
}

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

// CPF (11 dígitos) ou CNPJ (14 dígitos) — nenhum outro tamanho é aceito,
// mesma regra do backend.
export function isValidCpfOrCnpj(raw: string): boolean {
  const digits = onlyDigits(raw);
  if (digits.length === 11) return isValidCpf(digits);
  if (digits.length === 14) return isValidCnpj(digits);
  return false;
}

// Máscara progressiva: só dígitos → CPF (000.000.000-00) enquanto digita até
// 11, CNPJ (00.000.000/0000-00) a partir do 12º dígito. Mesmo padrão de
// maskBrazilianPostalCode (lib/shipping/postalCode.ts): aceita colar com
// pontuação, sempre reconstrói a máscara a partir dos dígitos.
export function maskCpfCnpj(raw: string): string {
  const digits = onlyDigits(raw).slice(0, 14);
  if (digits.length <= 11) {
    const p1 = digits.slice(0, 3);
    const p2 = digits.slice(3, 6);
    const p3 = digits.slice(6, 9);
    const p4 = digits.slice(9, 11);
    let out = p1;
    if (p2) out += `.${p2}`;
    if (p3) out += `.${p3}`;
    if (p4) out += `-${p4}`;
    return out;
  }
  const p1 = digits.slice(0, 2);
  const p2 = digits.slice(2, 5);
  const p3 = digits.slice(5, 8);
  const p4 = digits.slice(8, 12);
  const p5 = digits.slice(12, 14);
  let out = p1;
  if (p2) out += `.${p2}`;
  if (p3) out += `.${p3}`;
  if (p4) out += `/${p4}`;
  if (p5) out += `-${p5}`;
  return out;
}
