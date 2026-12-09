import { z } from 'zod';

const configSchema = z.object({
  NODE_ENV: z.string().optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(3125),
  HOST: z.string().min(1).default('127.0.0.1'),
  BASE_URL: z.url(),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  ALLOWED_EMAILS: z.string().min(1).transform((value) => value.split(',').map((email) => email.trim().toLowerCase()).filter(Boolean)).refine((emails) => emails.length > 0),
  SESSION_SECRET: z.string().min(1),
  TEMPEST_BEARER_TOKEN: z.string().min(1),
  TEMPEST_WORKER_TOKEN: z.string().min(1),
  TEMPEST_AUTH: z.enum(['google', 'dev']).default('google'),
  TEMPEST_DB_FILE: z.string().min(1).default('./data/tempest.db'),
  TEMPEST_STORE: z.enum(['fs', 's3']).default('fs'),
  TEMPEST_FS_ROOT: z.string().min(1).default('./data/objects'),
  TEMPEST_PART_SIZE: z.coerce.number().int().positive().default(104857600),
  TEMPEST_FONT_DIR: z.string().optional(),
  R2_ENDPOINT: z.string().optional(),
  R2_BUCKET: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
}).refine((config) => config.TEMPEST_STORE !== 's3' || Boolean(config.R2_ENDPOINT && config.R2_BUCKET && config.R2_ACCESS_KEY_ID && config.R2_SECRET_ACCESS_KEY), { message: 'R2 configuration is required for s3' }).refine((config) => config.NODE_ENV !== 'production' || config.TEMPEST_AUTH !== 'dev', {
  message: 'TEMPEST_AUTH=dev is not allowed in production',
});

export type Config = z.infer<typeof configSchema>;

export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return configSchema.parse(env);
}
