export type ExtensionNavItem = {
  href: string;
  label: string;
};

/** Links the app header adds to its main nav. The header runs in the browser, so keep this file data-only. */
export const navItems: ExtensionNavItem[] = [];
