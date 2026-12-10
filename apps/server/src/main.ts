import { createApp } from './app';

async function main() {
  const app = await createApp();
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, '0.0.0.0');
  console.log(`Hivemind server on :${port}`);
}

void main();
