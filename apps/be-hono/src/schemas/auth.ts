import { z } from "zod";

/** Kontrak POST /v1/auth/sso/exchange — code + state dari callback client tipis. */
export const exchangeSchema = z.object({
  code: z.string().min(1),
  state: z.string().min(1),
});

export type ExchangeInput = z.infer<typeof exchangeSchema>;
