import { createJunctionState, type TimingConfig } from '../domain/state.js';
import { JunctionActor } from './junction-actor.js';
import type { ControllerPort, JunctionRepository } from './ports.js';

export interface RegistryDeps {
  repo: JunctionRepository;
  controller: ControllerPort;
  clock?: () => number;
  onError?: (err: unknown) => void;
}

export class UnknownJunctionError extends Error {
  constructor(id: string) {
    super(`junction ${id} not found`);
    this.name = 'UnknownJunctionError';
  }
}

/** Owns one actor per junction. Junctions can be added at runtime; nothing is hardcoded to A. */
export class JunctionRegistry {
  private readonly actors = new Map<string, JunctionActor>();
  private readonly clock: () => number;

  constructor(private readonly deps: RegistryDeps) {
    this.clock = deps.clock ?? Date.now;
  }

  /**
   * Startup / crash recovery: load every junction from the database and replay RECOVER,
   * which re-sends the last desired signals and restarts any interrupted clearance.
   */
  async start(options: { seedDefault?: boolean } = {}): Promise<void> {
    const stored = await this.deps.repo.loadAll();
    for (const junction of stored) {
      const actor = this.spawn(junction);
      await actor.dispatch({ type: 'RECOVER' });
    }
    if (stored.length === 0 && options.seedDefault) {
      await this.create({ id: 'A', name: 'Junction A' });
    }
  }

  async create(input: { id: string; name: string; timing?: Partial<TimingConfig> }): Promise<JunctionActor> {
    const now = this.clock();
    const state = createJunctionState(input.id, input.name, now, input.timing);
    await this.deps.repo.create(state, [
      { at: now, eventType: 'JUNCTION_CREATED', direction: null, mode: state.mode, details: { name: input.name, timing: state.timing } },
    ]);
    const actor = this.spawn({ state, version: 0 });
    await actor.dispatch({ type: 'RECOVER' });
    return actor;
  }

  get(id: string): JunctionActor {
    const actor = this.actors.get(id);
    if (!actor) throw new UnknownJunctionError(id);
    return actor;
  }

  has(id: string): boolean {
    return this.actors.has(id);
  }

  list(): JunctionActor[] {
    return [...this.actors.values()];
  }

  stop(): void {
    for (const actor of this.actors.values()) actor.stop();
  }

  private spawn(stored: { state: ReturnType<typeof createJunctionState>; version: number }): JunctionActor {
    const actor = new JunctionActor(stored, {
      repo: this.deps.repo,
      controller: this.deps.controller,
      clock: this.clock,
      onError: this.deps.onError,
    });
    this.actors.set(stored.state.id, actor);
    return actor;
  }
}
