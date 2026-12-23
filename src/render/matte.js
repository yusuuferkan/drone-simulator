import { MeshStandardNodeMaterial } from 'three/webgpu';
import { mix, vec3, diffuseColor, metalness, specularColor, specularColorBlended, specularF90 } from 'three/tsl';

/**
 * Standard material with the reflection turned down. Leaves, grass and soil
 * are rough at a scale the microfacet model does not see, so its grazing
 * Fresnel term would paint them white against a low sun.
 */
export class MatteMaterial extends MeshStandardNodeMaterial {
  constructor(params, gloss = 0.1) {
    super(params);
    this.gloss = gloss;
  }
  setupSpecular() {
    const f0 = vec3(0.04 * this.gloss);
    specularColor.assign(f0);
    specularColorBlended.assign(mix(f0, diffuseColor.rgb, metalness));
    specularF90.assign(this.gloss);
  }
  customProgramCacheKey() {
    return `${super.customProgramCacheKey()}matte${this.gloss}`;
  }
}
