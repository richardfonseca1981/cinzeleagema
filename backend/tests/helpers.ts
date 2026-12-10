import jwt from "jsonwebtoken";
import { prisma } from "../src/lib/prisma";
import { env } from "../src/lib/env";

export async function cleanDatabase() {
  // Payment tem onDelete: Restrict para Order — precisa sair antes.
  // Reservation é Cascade (Order e Product), mas apagamos explícito aqui
  // também, pela mesma razão de clareza/ordem do resto desta função.
  await prisma.payment.deleteMany();
  await prisma.reservation.deleteMany();
  await prisma.order.deleteMany();
  await prisma.shippingRate.deleteMany();
  await prisma.shippingZone.deleteMany();
  await prisma.productImage.deleteMany();
  await prisma.product.deleteMany();
  await prisma.subcategory.deleteMany();
  await prisma.category.deleteMany();
  await prisma.adminUser.deleteMany();
  await prisma.adminActionLog.deleteMany();
  await prisma.mlTemplate.deleteMany();
}

export function generateTestToken(overrides: Partial<{ sub: string; username: string; role: string }> = {}) {
  return jwt.sign(
    { sub: overrides.sub ?? "test-admin-id", username: overrides.username ?? "admin", role: overrides.role ?? "admin" },
    env.JWT_SECRET,
    { expiresIn: "1h" }
  );
}
