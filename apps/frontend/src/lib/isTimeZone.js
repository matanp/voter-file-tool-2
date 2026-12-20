/**
 * Whether `Intl` knows `zone` as a time zone. Plain JS so `env.js`, which Node
 * loads untranspiled through `next.config.ts`, shares it with the app.
 *
 * @param {string} zone
 * @returns {boolean}
 */
export function isTimeZone(zone) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}
