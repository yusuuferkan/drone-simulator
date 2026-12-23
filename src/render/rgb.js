import { Color } from 'three/webgpu';
import { vec3 } from 'three/tsl';

/** sRGB hex -> linear vec3 constant for node graphs. */
export const rgb = (hex) => vec3(...new Color(hex).toArray());
