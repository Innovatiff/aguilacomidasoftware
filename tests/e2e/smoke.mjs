// First light: does the delivery app open, sign the office in, and show both libretas?
import {
  startDatabase, stopDatabase, seed, account, startSite, open, closeBrowser, check, tally, until,
} from './harness.mjs';
import { ADMIN, baseSeed } from './seeds.mjs';

await startDatabase();
await seed(baseSeed());
await account(ADMIN.email, ADMIN.password);
const site = await startSite();

const app = await open(site, { path: '/entregas' });
const { page } = app;
await until(async () => (await app.text()).includes('Activa este teléfono'));
console.log('door:', (await app.text()).slice(0, 300));
await page.getByRole('button', { name: 'Soy de la oficina: entrar con mi cuenta' }).click();
await page.locator('#ent-email').fill(ADMIN.email);
await page.locator('#ent-pass').fill(ADMIN.password);
await page.getByRole('button', { name: 'Entrar', exact: true }).click();
const home = await until(async () => { const text = await app.text(); return text.includes('Libreta 1') ? text : ''; }, { ms: 10000 });
console.log('home:', (home || await app.text()).slice(0, 700));
check('the office signs in and sees both libretas', home && home.includes('Libreta 2'));
console.log('errors:', app.errors);
console.log('blocked:', [...new Set(app.blocked.map((url) => new URL(url).hostname))]);
await page.screenshot({ path: process.env.SHOT || '/tmp/claude-0/s/520524253308/scratchpad/smoke-home.png' });
await app.close();
await closeBrowser();
await site.close();
await stopDatabase();
process.exit(tally());
