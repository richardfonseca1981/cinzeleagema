import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { isPaymentsEnabled } from "../../lib/payments/flags";

// Protege as rotas do checkout de pagamento (feat/pagamento-checkout-frontend).
// Com VITE_PAYMENTS_ENABLED desligada (padrão — produção hoje), /checkout e
// /checkout/:orderId redirecionam para o carrinho em vez de renderizar
// qualquer coisa nova: o site fica byte-a-byte igual ao de antes desta PR
// para quem não tem a flag.
export function PaymentsGate({ children }: { children: ReactNode }) {
  if (!isPaymentsEnabled()) return <Navigate to="/carrinho" replace />;
  return <>{children}</>;
}
