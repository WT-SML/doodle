import osd from "openseadragon"
import { createDoodle } from "./create-doodle.ts"
import { Doodle } from "./doodle.ts"

export { createDoodle, Doodle, osd as OpenSeadragon }
export type * from "./types.ts"
export default createDoodle
