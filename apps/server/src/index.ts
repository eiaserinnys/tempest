import { buildApp } from './app.js';
import { readConfig } from './config.js';

const config = readConfig();
await buildApp().listen({ port: config.PORT, host: config.HOST });
