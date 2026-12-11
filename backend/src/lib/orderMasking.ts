// Mascara CPF/CNPJ para a LISTA de pedidos do admin (feat/admin-pedidos-lista)
// — o documento completo só aparece no detalhe do pedido (PR 2). Mantém só
// os 2 últimos caracteres; todo o resto (dígitos e pontuação, já que
// Order.document não tem máscara de formato definida, ver schema.prisma)
// vira "*", preservando o comprimento original.
export function maskDocument(document: string | null): string | null {
  if (!document) return document;
  if (document.length <= 2) return "*".repeat(document.length);
  return "*".repeat(document.length - 2) + document.slice(-2);
}
