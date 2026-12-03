// Generic design-critique capture flow: each path the driver loads, scrolled through `main` as parts
// <slug>, <slug>-b, <slug>-c, ... For planned critiques of a page whose first load is the state the ticket
// redesigns (the signed-in home, a list page). Name the shots with SHOT_PREFIX, e.g. SHOT_PREFIX=before-.
import { COLD_TIMEOUT, snapScrolled } from './lib.mjs';

export const firstShot = false;

export default async function (page, { snap, path }) {
  page.setDefaultTimeout(COLD_TIMEOUT);
  const slug = path.replace(/^\/+|\/+$/g, '').replace(/[^a-z0-9]+/gi, '-') || 'home';
  await snapScrolled(page, snap, `${process.env.SHOT_PREFIX ?? ''}${slug}`, 'main');
}
