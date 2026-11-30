import { Router } from "express";
import { asyncHandler } from "../utils/asyncHandler";
import { createOrderSchema } from "../schemas/order.schema";

export const orderRouter = Router();

// Rota pública: o site não tem checkout com pagamento nem integração de
// entrega de pedido (decisão definitiva: este projeto não usa o FluxioDesk,
// ver CONTEXT.md). Só valida o payload e sempre responde delivered=false,
// para o frontend cair no link do WhatsApp.
orderRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    createOrderSchema.parse(req.body);
    return res.json({ delivered: false });
  })
);
