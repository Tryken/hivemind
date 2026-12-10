/** Columns with more loaded cards than this are rendered through the virtualizer. */
export const VIRTUALIZE_THRESHOLD = 50;
/** Cards rendered above/below the visible area. */
export const VIRTUAL_OVERSCAN = 8;
/** Initial height guess per card before it is measured. */
export const VIRTUAL_ESTIMATE = 88;

export const shouldVirtualize = (count: number) => count > VIRTUALIZE_THRESHOLD;
