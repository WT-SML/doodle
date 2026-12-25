import { Doodle } from "./doodle.js"

// Doodle factory. Keeps the v1 call style: createDoodle({ viewer, ...callbacks }).
export const createDoodle = (conf) => new Doodle(conf)
