export {
  attachGlobalUniformsWithLights,
  CAMPUS_PALETTE,
  createCelMaterial,
  createGlobalArtUniforms,
  updateGlobalArtUniforms,
  type CelMaterialOptions,
  type GlobalArtUniforms,
} from './CelMaterialFactory';

export {
  attachOutlineMesh,
  computeSmoothNormals,
  type AttachOutlineOptions,
} from './OutlinePassHelper';

export {
  createWaterRippleNormalTexture,
  disposeProceduralTextures,
  getFoliageCardTexture,
  getProceduralPbrTextures,
  getWaterRippleNormalTexture,
  type FoliageCardKind,
  type PbrSurfaceMaterialKind,
  type PbrTextureSet,
} from './ProceduralTextures';

export {
  createCampusWaterMaterial,
  createCampusWaterReflector,
  disposeWaterShaderResources,
  type CampusWaterMaterialOptions,
  type CampusWaterReflectorHandle,
  type CampusWaterReflectorOptions,
} from './WaterShader';

export {
  FoliageSystem,
  type GrassSurfaceConfig,
} from './FoliageSystem';

export {
  createCampusRoadMaterial,
  setRoadTunnelBounds,
  updateRoadLampUniforms,
  type CampusRoadMaterialOptions,
  type CampusRoadSurfaceKind,
} from './RoadShader';

export {
  DayNightLighting,
  type DayNightLightingFlags,
} from './DayNightLighting';

export { PerfManager } from './PerfManager';

export {
  CampusEngine,
  type PreRenderCallback,
} from './CampusEngine';
