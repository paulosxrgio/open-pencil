/** What titles, the installed app, and the brand mark call the product (`VITE_OPENPENCIL_PRODUCT_NAME`). */
export const PRODUCT_NAME = __OPENPENCIL_PRODUCT_NAME__

/**
 * Cloud's own label, such as "OpenPencil Cloud", in a build that ships under OpenPencil's name, and
 * the product's name in one that ships under its own.
 */
export function cloudProductLabel(openPencilLabel: string): string {
  return PRODUCT_NAME === 'OpenPencil' ? openPencilLabel : PRODUCT_NAME
}
