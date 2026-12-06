import { SimulatedController } from '../controller/simulated-controller.js';
import type { JunctionRepository } from './ports.js';
import { JunctionRegistry } from './registry.js';

/** Wires the registry and the simulated controller together. */
export function createSystem(repo: JunctionRepository, options: { onError?: (err: unknown) => void; clock?: () => number } = {}) {
  const controller = new SimulatedController();
  const registry = new JunctionRegistry({ repo, controller, onError: options.onError, clock: options.clock });
  controller.onResponse((junctionId, commandId, result) => {
    if (!registry.has(junctionId)) return;
    registry
      .get(junctionId)
      .dispatch({ type: 'CONTROLLER_RESPONSE', commandId, result })
      .catch((err) => options.onError?.(err));
  });
  return {
    controller,
    registry,
    stop() {
      registry.stop();
      controller.stop();
    },
  };
}

export type System = ReturnType<typeof createSystem>;
