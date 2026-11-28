export const DEFAULT_PORT = 7848;

export function port(env = process.env) { return Number(env.PORT) || DEFAULT_PORT; }
export function scanMaxBytes(env = process.env) { return Number(env.OBSRUN_SCAN_MAX_BYTES) || 1_048_576; }
