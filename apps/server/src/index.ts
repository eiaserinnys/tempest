import { buildApp } from './app.js';

await buildApp().listen({ port: 3125, host: '0.0.0.0' });
