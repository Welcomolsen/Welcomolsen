/**
 * Horloge logique hybride (HLC).
 *
 * Chaque modification locale reçoit un horodatage HLC. Il combine l'heure
 * murale (ms), un compteur logique et l'identifiant de l'appareil. Sa forme
 * texte se compare lexicographiquement : `a > b` (comparaison de chaînes)
 * signifie que `a` est postérieur à `b`, même si l'horloge d'un appareil
 * dérive ou recule. C'est la base de la résolution « dernier écrit gagne ».
 */

export interface HlcState {
  /** Heure murale logique, en millisecondes. */
  wall: number;
  /** Compteur logique pour départager les événements de la même milliseconde. */
  counter: number;
  /** Identifiant stable de l'appareil (départage final). */
  node: string;
}

/** HLC minimal : plus ancien que tout horodatage réel (utilisé pour les données initiales). */
export const HLC_ZERO = "000000000000000:00000:seed";

/** Dérive maximale tolérée d'un horodatage distant par rapport à l'horloge locale. */
export const MAX_DRIFT_MS = 24 * 60 * 60 * 1000;

const WALL_WIDTH = 15;
const COUNTER_WIDTH = 5;
const MAX_COUNTER = 99_999;

export function formatHlc(s: HlcState): string {
  return `${String(s.wall).padStart(WALL_WIDTH, "0")}:${String(s.counter).padStart(COUNTER_WIDTH, "0")}:${s.node}`;
}

export function parseHlc(text: string): HlcState {
  const first = text.indexOf(":");
  const second = text.indexOf(":", first + 1);
  if (first < 0 || second < 0) throw new Error(`HLC invalide : ${text}`);
  const wall = Number(text.slice(0, first));
  const counter = Number(text.slice(first + 1, second));
  const node = text.slice(second + 1);
  if (!Number.isFinite(wall) || !Number.isFinite(counter) || !node) throw new Error(`HLC invalide : ${text}`);
  return { wall, counter, node };
}

export function compareHlc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Horloge HLC d'un appareil. `now` est injectable pour les tests. */
export class HybridClock {
  private wall = 0;
  private counter = 0;

  constructor(
    readonly node: string,
    private readonly now: () => number = () => Date.now(),
  ) {
    if (!/^[A-Za-z0-9_-]+$/.test(node)) throw new Error("Identifiant d'appareil HLC invalide");
  }

  /** Horodatage pour un événement local (modification). */
  tick(): string {
    const physical = this.now();
    if (physical > this.wall) {
      this.wall = physical;
      this.counter = 0;
    } else {
      this.counter += 1;
      if (this.counter > MAX_COUNTER) {
        this.wall += 1;
        this.counter = 0;
      }
    }
    return formatHlc({ wall: this.wall, counter: this.counter, node: this.node });
  }

  /**
   * Intègre un horodatage reçu (synchronisation) pour que les prochaines
   * modifications locales soient toujours postérieures à ce qu'on a vu.
   * Un horodatage trop en avance sur l'heure locale est ignoré (horloge distante déréglée).
   */
  receive(remote: string): void {
    const r = parseHlc(remote);
    const physical = this.now();
    if (r.wall > physical + MAX_DRIFT_MS) return;
    const wall = Math.max(this.wall, r.wall, physical);
    if (wall === this.wall && wall === r.wall) this.counter = Math.max(this.counter, r.counter) + 1;
    else if (wall === this.wall) this.counter += 1;
    else if (wall === r.wall) this.counter = r.counter + 1;
    else this.counter = 0;
    this.wall = wall;
    if (this.counter > MAX_COUNTER) {
      this.wall += 1;
      this.counter = 0;
    }
  }
}
