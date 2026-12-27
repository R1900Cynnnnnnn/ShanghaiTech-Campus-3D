import type { CampusEventMap } from '../types/campus';

export type EventHandler<TPayload> = (payload: TPayload) => void;

type EmitArgs<TPayload> = [TPayload] extends [void] ? [payload?: void] : [payload: TPayload];

/**
 * Strongly typed synchronous pub/sub event bus with zero allocations per emit.
 */
export class EventBus<TEventMap extends object = CampusEventMap> {
  private readonly listeners = new Map<keyof TEventMap, Set<EventHandler<unknown>>>();

  on<K extends keyof TEventMap>(event: K, handler: EventHandler<TEventMap[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set<EventHandler<unknown>>();
      this.listeners.set(event, set);
    }
    set.add(handler as EventHandler<unknown>);
    return () => {
      this.off(event, handler);
    };
  }

  off<K extends keyof TEventMap>(event: K, handler: EventHandler<TEventMap[K]>): void {
    const set = this.listeners.get(event);
    if (!set) return;
    set.delete(handler as EventHandler<unknown>);
    if (set.size === 0) {
      this.listeners.delete(event);
    }
  }

  emit<K extends keyof TEventMap>(event: K, ...args: EmitArgs<TEventMap[K]>): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    const payload = args[0] as TEventMap[K];
    for (const handler of set) {
      (handler as EventHandler<TEventMap[K]>)(payload);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
