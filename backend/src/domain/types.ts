// Domain engine: pure TypeScript, no HTTP or database imports allowed here.

export const DIRECTIONS = ['NORTH', 'SOUTH', 'EAST', 'WEST'] as const;
export type Direction = (typeof DIRECTIONS)[number];

export const SIGNAL_STATES = ['GREEN', 'YELLOW', 'RED'] as const;
export type SignalState = (typeof SIGNAL_STATES)[number];
