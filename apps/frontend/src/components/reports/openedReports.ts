/**
 * Reports opened since the app loaded. Outside React because Back can mount
 * /reports again with old data, in which an opened report is still generating.
 */
export const openedReports = new Set<string>();
