/**
 * The parts of Babylon.js the city uses, and nothing else. Import from here, never from the "@babylonjs/core" package itself:
 * the whole engine is 8 MB of code, which a phone has to download and compile before it shows anything.
 *
 * Each line brings a module with what it registers. The plain imports below are abilities the scene needs
 * without naming them; one that is missing shows as "... needs to be imported before" in the console.
 * WebGPU (webgpu.ts) and headsets (xr.ts) load only where they're used.
 */
export { Animation } from "@babylonjs/core/Animations/animation.js";
export { CubicEase, EasingFunction } from "@babylonjs/core/Animations/easing.js";
export { AssetContainer } from "@babylonjs/core/assetContainer.js";
export { Sound } from "@babylonjs/core/Audio/sound.js";
export { VertexBuffer } from "@babylonjs/core/Buffers/buffer.js";
export { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera.js";
export { Ray } from "@babylonjs/core/Culling/ray.js";
export { Constants } from "@babylonjs/core/Engines/constants.js";
export { Engine } from "@babylonjs/core/Engines/engine.js";
export { EngineInstrumentation } from "@babylonjs/core/Instrumentation/engineInstrumentation.js";
export { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation.js";
export { GlowLayer } from "@babylonjs/core/Layers/glowLayer.js";
export { HighlightLayer } from "@babylonjs/core/Layers/highlightLayer.js";
export { DirectionalLight } from "@babylonjs/core/Lights/directionalLight.js";
export { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight.js";
export { PointLight } from "@babylonjs/core/Lights/pointLight.js";
export { CascadedShadowGenerator } from "@babylonjs/core/Lights/Shadows/cascadedShadowGenerator.js";
export { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader.js";
export { ColorCurves } from "@babylonjs/core/Materials/colorCurves.js";
export { Effect } from "@babylonjs/core/Materials/effect.js";
export { ImageProcessingConfiguration } from "@babylonjs/core/Materials/imageProcessingConfiguration.js";
export { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial.js";
export { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial.js";
export { PBRMetallicRoughnessMaterial } from "@babylonjs/core/Materials/PBR/pbrMetallicRoughnessMaterial.js";
export { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial.js";
export { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial.js";
export { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture.js";
export { NoiseProceduralTexture } from "@babylonjs/core/Materials/Textures/Procedurals/noiseProceduralTexture.js";
export { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture.js";
export { Texture } from "@babylonjs/core/Materials/Textures/texture.js";
export { VideoTexture } from "@babylonjs/core/Materials/Textures/videoTexture.js";
export { Curve3 } from "@babylonjs/core/Maths/math.path.js";
export { Color3, Color4 } from "@babylonjs/core/Maths/math.color.js";
export { Scalar } from "@babylonjs/core/Maths/math.scalar.js";
export { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector.js";
export { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh.js";
export { Mesh } from "@babylonjs/core/Meshes/mesh.js";
export { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData.js";
export { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder.js";
export { TransformNode } from "@babylonjs/core/Meshes/transformNode.js";
export { Tools } from "@babylonjs/core/Misc/tools.js";
export { ParticleSystem } from "@babylonjs/core/Particles/particleSystem.js";
export { DefaultRenderingPipeline } from "@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline.js";
export { SSAO2RenderingPipeline } from "@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssao2RenderingPipeline.js";
export { ReflectionProbe } from "@babylonjs/core/Probes/reflectionProbe.js";
export { Scene } from "@babylonjs/core/scene.js";
export type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine.js";
export type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh.js";
export type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture.js";
export type { Camera } from "@babylonjs/core/Cameras/camera.js";
export type { Light } from "@babylonjs/core/Lights/light.js";
export type { Material } from "@babylonjs/core/Materials/material.js";

import "@babylonjs/core/Animations/animatable.js";
import "@babylonjs/core/Audio/audioEngine.js";
import "@babylonjs/core/Audio/audioSceneComponent.js";
import "@babylonjs/core/Collisions/collisionCoordinator.js";
import "@babylonjs/core/Culling/ray.js";
import "@babylonjs/core/Culling/Octrees/octreeSceneComponent.js";
import "@babylonjs/core/Engines/AbstractEngine/index.js";
import "@babylonjs/core/Engines/Extensions/index.js";
import "@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent.js";
import "@babylonjs/core/Loading/loadingScreen.js";
import "@babylonjs/core/Loading/Plugins/babylonFileLoader.js";
import "@babylonjs/core/Materials/Textures/Loaders/index.js";
import "@babylonjs/core/Meshes/thinInstanceMesh.js";
import "@babylonjs/core/Particles/particleSystemComponent.js";
import "@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent.js";
import "@babylonjs/core/Rendering/boundingBoxRenderer.js";
import "@babylonjs/core/Rendering/depthRendererSceneComponent.js";
import "@babylonjs/core/Rendering/geometryBufferRendererSceneComponent.js";
import "@babylonjs/core/Rendering/prePassRendererSceneComponent.js";

// These fail silently when missing (the sky's ambient light is one), so everything the renderer leans on is named.
import "@babylonjs/core/Animations/animationGroup.js";
import "@babylonjs/core/Cameras/targetCamera.js";
import "@babylonjs/core/Cameras/freeCamera.js";
import "@babylonjs/core/Cameras/touchCamera.js";
import "@babylonjs/core/Cameras/freeCameraInputsManager.js";
import "@babylonjs/core/Layers/effectLayerSceneComponent.js";
import "@babylonjs/core/Materials/fresnelParameters.js";
import "@babylonjs/core/Materials/materialPluginBase.js";
import "@babylonjs/core/Materials/materialPluginManager.js";
import "@babylonjs/core/Materials/PBR/pbrBaseMaterial.js";
import "@babylonjs/core/Materials/Textures/baseTexture.js";
import "@babylonjs/core/Materials/Textures/baseTexture.polynomial.js";
import "@babylonjs/core/Materials/Textures/cubeTexture.js";
import "@babylonjs/core/Materials/Textures/htmlElementTexture.js";
import "@babylonjs/core/Materials/Textures/Procedurals/proceduralTexture.js";
import "@babylonjs/core/Meshes/abstractMesh.js";
import "@babylonjs/core/Meshes/linesMesh.js";
import "@babylonjs/core/Meshes/subMesh.project.js";
import "@babylonjs/core/Misc/environmentTextureTools.js";
import "@babylonjs/core/Misc/fileTools.js";
import "@babylonjs/core/Particles/baseParticleSystem.js";
import "@babylonjs/core/PostProcesses/bloomMergePostProcess.js";
import "@babylonjs/core/PostProcesses/blurPostProcess.js";
import "@babylonjs/core/PostProcesses/chromaticAberrationPostProcess.js";
import "@babylonjs/core/PostProcesses/circleOfConfusionPostProcess.js";
import "@babylonjs/core/PostProcesses/depthOfFieldBlurPostProcess.js";
import "@babylonjs/core/PostProcesses/extractHighlightsPostProcess.js";
import "@babylonjs/core/PostProcesses/fxaaPostProcess.js";
import "@babylonjs/core/PostProcesses/grainPostProcess.js";
import "@babylonjs/core/PostProcesses/passPostProcess.js";
import "@babylonjs/core/PostProcesses/postProcess.js";
import "@babylonjs/core/PostProcesses/sharpenPostProcess.js";
import "@babylonjs/core/Rendering/depthRenderer.js";
import "@babylonjs/core/Rendering/geometryBufferRenderer.js";
import "@babylonjs/core/Rendering/prePassRenderer.js";
import "@babylonjs/core/Rendering/subSurfaceSceneComponent.js";
