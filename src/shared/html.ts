const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

/** Escape text for use inside HTML element content or a double-quoted attribute. */
export const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ENTITIES[c] ?? c);
