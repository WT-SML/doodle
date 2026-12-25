import { Doodle } from "./doodle.ts"
import type { DoodleOptions } from "./types.ts"

// Doodle factory. Keeps the v1 call style: createDoodle({ viewer, ...callbacks }).
export const createDoodle = (conf: DoodleOptions): Doodle => new Doodle(conf)
