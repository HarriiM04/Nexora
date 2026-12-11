import { z } from "zod";

const httpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((u) => u.startsWith("http://") || u.startsWith("https://"), {
    message: "Webhook URL must use http or https",
  });

export const severitySchema = z.enum(["P1", "P2", "P3"]);
export const statusSchema = z.enum(["OPEN", "INVESTIGATING", "MITIGATED", "RESOLVED"]);

export const createTaskSchema = z.object({
  title: z.string().trim().min(1, "Incident summary is required").max(200),
  description: z.string().trim().max(2000).nullish(),
  severity: severitySchema.optional(),
  status: statusSchema.optional(),
  service: z.string().trim().min(1).max(40).optional(),
  dueAt: z.string().datetime().nullish(),
  webhookUrl: httpUrlSchema.nullish(),
});

export const updateTaskSchema = createTaskSchema.partial().extend({
  done: z.boolean().optional(),
});
